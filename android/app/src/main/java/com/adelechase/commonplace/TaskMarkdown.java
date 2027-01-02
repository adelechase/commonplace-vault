package com.adelechase.commonplace;

import java.time.LocalDate;
import java.util.*;
import java.util.regex.*;
import org.json.JSONObject;

/** Safe scalar changes to a task's existing front matter. Preserve every other byte. */
final class TaskMarkdown {
    private static final Pattern FRONT=Pattern.compile("^\\uFEFF?---[ \\t]*(?:\\r\\n|\\n)");
    private static final Pattern FIELD=Pattern.compile("^([a-z_]+):[ \\t]*(.*)$");
    private static final Set<String> EDITABLE=Set.of("status","completed_on","updated","due");
    static String date(String value){
        if(value==null||value.isEmpty())return "";
        if(!value.matches("\\d{4}-\\d{2}-\\d{2}"))throw new IllegalArgumentException("Enter a date as YYYY-MM-DD.");
        try{return LocalDate.parse(value).toString();}catch(Exception e){throw new IllegalArgumentException("That date is not valid.");}
    }
    static String startDate(RemoteVaultCatalog.Properties p,RemoteVaultCatalog.Entry e){
        // Use original note creation, never last modified or the optional legacy scheduled property.
        return p.created.isEmpty()?RemoteVaultCatalog.timestampDay(e.created):p.created;
    }
    static String newTask(String title,String due,String today){
        title=title.trim();if(title.isEmpty()||title.length()>250||title.codePoints().anyMatch(Character::isISOControl))throw new IllegalArgumentException("Enter a task title (up to 250 characters).");
        due=date(due);today=date(today);
        String heading=title.replaceAll("([\\\\#*_\\[\\]`<>])","\\\\$1");
        return "---\ntype: task\nschema_version: 1\ntitle: "+JSONObject.quote(title)+"\ncreated: "+today+"\nupdated: "+today+"\nstatus: next\nscheduled: "+today+"\ndue: "+due+"\ncompleted_on: \nprivacy: personal\n---\n# "+heading+"\n";
    }
    static boolean taskToggleable(RemoteVaultCatalog.Properties p){
        return p.valid&&!p.restricted&&"task".equals(p.type)
            && (p.openTask()||Set.of("done","completed").contains(p.status)||(!p.completed.isEmpty()&&!Set.of("cancelled","canceled","archived").contains(p.status)));
    }
    static boolean localEditable(RemoteVaultCatalog.Properties p){
        return taskToggleable(p)
            &&(p.source.isEmpty()||Set.of("commonplace","local","manual").contains(p.source.toLowerCase(Locale.ROOT)))&&p.sourceId.isEmpty();
    }
    static String complete(String raw,boolean completed,String today){
        date(today);
        RemoteVaultCatalog.Properties p=RemoteVaultCatalog.properties(raw);
        if(!localEditable(p))throw new IllegalArgumentException("This task cannot be changed locally.");
        return update(raw,statusChanges(completed,today));
    }
    private static Map<String,String> statusChanges(boolean completed,String today){
        Map<String,String> updates=new LinkedHashMap<>();updates.put("status",completed?"done":"next");
        updates.put("completed_on",completed?today:"");updates.put("updated",today);
        return updates;
    }
    // Called only after Bee confirms the explicit checkbox change. Preserve the
    // source link so existing status reconciliation continues to recognize the note.
    static String completeBee(String raw,String id,boolean completed,String today){
        today=date(today);RemoteVaultCatalog.Properties p=RemoteVaultCatalog.properties(raw);
        if(!beeOrigin(p,id)||!taskToggleable(p))throw new IllegalArgumentException("The Bee task link does not match.");
        return update(raw,statusChanges(completed,today));
    }
    static String changeDue(String raw,String due,String today){
        due=date(due);today=date(today);
        if(!localEditable(RemoteVaultCatalog.properties(raw)))throw new IllegalArgumentException("This task cannot be changed locally.");
        Map<String,String> updates=new LinkedHashMap<>();updates.put("due",due);updates.put("updated",today);
        return update(raw,updates);
    }
    static boolean beeOrigin(RemoteVaultCatalog.Properties p,String id) {
        return p.valid&&!p.restricted&&"task".equals(p.type)&&"bee".equals(p.source)&&BeeConnectionClient.validId(id)&&id.equals(p.sourceId);
    }
    static String beeDue(String raw,String id,String due,String today) {
        due=date(due);today=date(today);
        if(!beeOrigin(RemoteVaultCatalog.properties(raw),id))throw new IllegalArgumentException("The Bee task link does not match.");
        Map<String,String> updates=new LinkedHashMap<>();updates.put("due",due);updates.put("updated",today);
        return update(raw,updates);
    }
    private static String update(String raw,Map<String,String> changes){
        if(!EDITABLE.containsAll(changes.keySet()))throw new IllegalArgumentException("Unsupported task field.");
        Matcher start=FRONT.matcher(raw);if(!start.find())throw new IllegalArgumentException("Task properties are missing.");
        String nl=raw.substring(start.start(),start.end()).endsWith("\r\n")?"\r\n":"\n";
        int pos=start.end();StringBuilder result=new StringBuilder(raw.substring(0,pos));Set<String> found=new HashSet<>();
        while(pos<raw.length()){
            int lf=raw.indexOf('\n',pos),end=lf<0?raw.length():lf+1;
            String full=raw.substring(pos,end);
            String line=full.endsWith("\r\n")?full.substring(0,full.length()-2):full.endsWith("\n")?full.substring(0,full.length()-1):full;
            if(line.matches("---[ \\t]*")){
                for(var entry:changes.entrySet())if(!found.contains(entry.getKey()))result.append(entry.getKey()).append(": ").append(entry.getValue()).append(nl);
                return result.append(raw.substring(pos)).toString();
            }
            Matcher f=FIELD.matcher(line);
            if(f.matches()&&changes.containsKey(f.group(1))){
                String name=f.group(1),value=f.group(2);
                if(end<raw.length()&&(raw.charAt(end)==' '||raw.charAt(end)=='\t')){
                    int next=raw.indexOf('\n',end);String following=raw.substring(end,next<0?raw.length():next).trim();
                    if(!following.isEmpty()&&!following.startsWith("#"))throw new IllegalArgumentException("Multiline task properties need manual editing.");
                }
                if(!found.add(name)||value.startsWith("|")||value.startsWith(">")||value.startsWith("[")||value.startsWith("{")||value.startsWith("&")||value.startsWith("*"))
                    throw new IllegalArgumentException("Ambiguous task properties. Edit the note manually.");
                // Preserve the suffix of a simple scalar, including any inline comment.
                // Only allow well-formed quoted strings; complex YAML is still refused.
                String suffix=scalarComment(value);
                result.append(name).append(": ").append(changes.get(name)).append(suffix).append(full.endsWith("\r\n")?"\r\n":full.endsWith("\n")?"\n":"");
            }else result.append(full);
            pos=end;
        }
        throw new IllegalArgumentException("Task properties are missing a closing delimiter.");
    }
    private static String scalarComment(String value){
        if(value.startsWith("\"")||value.startsWith("'")){
            char quote=value.charAt(0);int end=-1;
            for(int i=1;i<value.length();i++){
                char c=value.charAt(i);
                if(quote=='"'&&c=='\\'){i++;continue;}
                if(c==quote){
                    if(quote=='\''&&i+1<value.length()&&value.charAt(i+1)=='\''){i++;continue;}
                    end=i;break;
                }
            }
            if(end<0)throw new IllegalArgumentException("Invalid quoted task property.");
            String tail=value.substring(end+1);
            if(!tail.trim().isEmpty()&&!tail.trim().startsWith("#"))
                throw new IllegalArgumentException("Ambiguous quoted task property.");
            if(tail.trim().startsWith("#")&&(tail.isEmpty()||!Character.isWhitespace(tail.charAt(0))))
                throw new IllegalArgumentException("Ambiguous quoted task property.");
            return tail.trim().startsWith("#")?tail:"";
        }
        Matcher comment=Pattern.compile("\\s+#.*$").matcher(value);
        if(comment.find())return value.substring(comment.start());
        return "";
    }
    private TaskMarkdown(){}
}
