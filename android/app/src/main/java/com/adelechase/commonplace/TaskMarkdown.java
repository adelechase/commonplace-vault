package com.adelechase.commonplace;

import java.time.LocalDate;
import java.util.*;
import java.util.regex.*;
import org.json.JSONObject;

/** Safe scalar changes to a task's existing front matter. Preserve every other byte. */
final class TaskMarkdown {
    private static final Pattern FRONT=Pattern.compile("^\\uFEFF?---[ \\t]*(?:\\r\\n|\\n)");
    private static final Pattern FIELD=Pattern.compile("^([a-z_]+):[ \\t]*(.*)$");
    private static final Set<String> EDITABLE=Set.of("status","completed_on","updated","scheduled","due");
    private static final Set<String> OPEN=Set.of("next","open","planned","active","in_progress","todo","pending");
    static String date(String value){
        if(value==null||value.isEmpty())return "";
        if(!value.matches("\\d{4}-\\d{2}-\\d{2}"))throw new IllegalArgumentException("Enter a date as YYYY-MM-DD.");
        try{return LocalDate.parse(value).toString();}catch(Exception e){throw new IllegalArgumentException("That date is not valid.");}
    }
    static void dates(String start,String due){
        start=date(start);due=date(due);if(!start.isEmpty()&&!due.isEmpty()&&start.compareTo(due)>0)throw new IllegalArgumentException("Start date cannot be after the due date.");
    }
    static String newTask(String title,String start,String due,String today){
        title=title.trim();if(title.isEmpty()||title.length()>250||title.codePoints().anyMatch(Character::isISOControl))throw new IllegalArgumentException("Enter a task title (up to 250 characters).");
        dates(start,due);date(today);
        String heading=title.replaceAll("([\\\\#*_\\[\\]`<>])","\\\\$1");
        return "---\ntype: task\nschema_version: 1\ntitle: "+JSONObject.quote(title)+"\ncreated: "+today+"\nupdated: "+today+"\nstatus: next\nscheduled: "+start+"\ndue: "+due+"\ncompleted_on: \nprivacy: personal\n---\n# "+heading+"\n";
    }
    static boolean localEditable(RemoteVaultCatalog.Properties p){
        return p.valid&&!p.restricted&&"task".equals(p.type)&&(p.source.isEmpty()||Set.of("commonplace","local","manual").contains(p.source.toLowerCase(Locale.ROOT)))&&p.sourceId.isEmpty()&&
            (p.status.isEmpty()||OPEN.contains(p.status)||Set.of("done","completed").contains(p.status));
    }
    static String complete(String raw,boolean completed,String today){
        date(today);
        RemoteVaultCatalog.Properties p=RemoteVaultCatalog.properties(raw);
        if(!localEditable(p))throw new IllegalArgumentException("This task cannot be changed locally.");
        Map<String,String> updates=new LinkedHashMap<>();updates.put("status",completed?"done":"next");
        updates.put("completed_on",completed?today:"");updates.put("updated",today);
        return update(raw,updates);
    }
    static String changeDates(String raw,String start,String due,String today){
        dates(start,due);date(today);
        if(!localEditable(RemoteVaultCatalog.properties(raw)))throw new IllegalArgumentException("This task cannot be changed locally.");
        Map<String,String> updates=new LinkedHashMap<>();updates.put("scheduled",start);updates.put("due",due);updates.put("updated",today);
        return update(raw,updates);
    }
    static String beeNote(BeeTaskClient.Todo todo,String today) {
        if(!BeeTaskClient.validId(todo.id))throw new IllegalArgumentException("Invalid Bee task.");
        String clean=todo.text.replaceAll("[\\p{Cntrl}]+"," ").replaceAll("\\s+"," ").trim();
        int end=Math.min(250,clean.length());if(end>0&&end<clean.length()&&Character.isHighSurrogate(clean.charAt(end-1)))end--;
        String title=clean.isEmpty()?"Bee task "+todo.id:clean.substring(0,end);
        String created=todo.created.isEmpty()?today:date(todo.created);
        String front="---\ntype: task\nschema_version: 1\ntitle: "+JSONObject.quote(title)+"\ncreated: "+created+
            "\nupdated: "+created+"\nstatus: "+(todo.completed?"done":"next")+"\nsource: bee\nsource_id: "+JSONObject.quote(todo.id)+
            "\nprivacy: personal\ncompleted_on: \n---\n# "+title.replaceAll("([\\\\#*_\\[\\]`<>])","\\\\$1")+"\n\nLinked to Bee. Use the task completion control to synchronize its status.\n";
        if(!title.equals(clean))front+="\n## Original Bee task\n\n    "+todo.text.replace("\n","\n    ")+"\n";
        return front;
    }
    static boolean beeLinked(RemoteVaultCatalog.Properties p,String id) {
        return p.valid&&!p.restricted&&"task".equals(p.type)&&"bee".equals(p.source)&&BeeTaskClient.validId(id)&&id.equals(p.sourceId);
    }
    static String beeStatus(String raw,String id,boolean completed,String today){
        date(today);RemoteVaultCatalog.Properties props=RemoteVaultCatalog.properties(raw);
        if(!beeLinked(props,id))throw new IllegalArgumentException("The Bee task link does not match.");
        boolean before=Set.of("done","completed").contains(props.status)||!props.completed.isEmpty();
        if(before==completed)return raw;
        Map<String,String> updates=new LinkedHashMap<>();updates.put("status",completed?"done":"next");updates.put("completed_on",completed?today:"");updates.put("updated",today);
        return update(raw,updates);
    }
    static String beeDates(String raw,String id,String start,String due,String today) {
        dates(start,due);date(today);
        if(!beeLinked(RemoteVaultCatalog.properties(raw),id))throw new IllegalArgumentException("The Bee task link does not match.");
        Map<String,String> updates=new LinkedHashMap<>();updates.put("scheduled",start);updates.put("due",due);updates.put("updated",today);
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
                // preserve inline comment if present and simple; refuse ambiguous quoting.
                if(value.startsWith("\"")||value.startsWith("'"))throw new IllegalArgumentException("Quoted task status or date needs manual editing.");
                int comment=value.indexOf(" #");String suffix=comment>=0?value.substring(comment):"";
                result.append(name).append(": ").append(changes.get(name)).append(suffix).append(full.endsWith("\r\n")?"\r\n":full.endsWith("\n")?"\n":"");
            }else result.append(full);
            pos=end;
        }
        throw new IllegalArgumentException("Task properties are missing a closing delimiter.");
    }
    private TaskMarkdown(){}
}
