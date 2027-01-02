package com.adelechase.commonplace;

import java.time.*;
import java.util.*;
import java.util.regex.*;

/** Metadata only. Stable remote handles distinguish same-name files and folders. */
final class RemoteVaultCatalog {
    static final class Entry {
        final long id,parent,size,modified,created;
        final String name,path,fingerprint;
        final boolean folder,archive,hidden;
        Entry(long id,long parent,String name,String path,boolean folder,long size,long modified,long created,boolean archive,boolean hidden){
            this(id,parent,name,path,folder,size,modified,created,archive,hidden,"");
        }
        Entry(long id,long parent,String name,String path,boolean folder,long size,long modified,long created,boolean archive,boolean hidden,String fingerprint){
            this.id=id;this.parent=parent;this.name=name;this.path=path;this.fingerprint=fingerprint;this.folder=folder;this.size=size;
            this.modified=modified;this.created=created;this.archive=archive;this.hidden=hidden;
        }
        boolean note(){return !folder&&(name.toLowerCase(Locale.ROOT).endsWith(".md")||name.toLowerCase(Locale.ROOT).endsWith(".txt"));}
        String title(){return name.replaceFirst("(?i)\\.(md|txt)$","");}
        String folderPath(){int i=path.lastIndexOf('/');return i<0?"Vault root":path.substring(0,i);}
        String day(){return timestampDay(modified>0?modified:created);}
    }
    final long root;
    final List<Entry> entries;
    final boolean partial;
    final Map<Long,Integer> counts=new HashMap<>();
    RemoteVaultCatalog(long root,List<Entry> entries,boolean partial){
        this.root=root;this.entries=Collections.unmodifiableList(new ArrayList<>(entries));this.partial=partial;
        Map<Long,Long> parent=new HashMap<>();for(Entry e:entries)parent.put(e.id,e.parent);
        for(Entry e:entries)if(e.note()&&!e.archive&&!e.hidden&&!beeImportOnly(e)){
            long p=e.parent;Set<Long> visited=new HashSet<>();
            while(visited.add(p)){counts.merge(p,1,Integer::sum);if(p==root)break;Long next=parent.get(p);if(next==null)break;p=next;}
        }
    }
    /**
     * Incorporate one verified MEGA upload into this metadata snapshot. Never
     * manufacture folder paths or silently replace an unrelated collision. If
     * the destination or former revision is stale, return null for a refresh.
     */
    RemoteVaultCatalog withSavedNote(Entry original,Entry replacement){
        if(replacement==null||!replacement.note()||replacement.archive||replacement.hidden||
                replacement.fingerprint.isEmpty()||replacement.id==root)return null;
        String parentPath="";
        if(replacement.parent!=root){
            Entry folder=null;
            for(Entry e:entries)if(e.id==replacement.parent){
                if(folder!=null||!e.folder||e.hidden||e.archive)return null;
                folder=e;
            }
            if(folder==null)return null;
            parentPath=folder.path+"/";
        }
        if(!replacement.path.equals(parentPath+replacement.name))return null;
        if(original!=null&&(original.parent!=replacement.parent||!original.name.equals(replacement.name)))return null;
        ArrayList<Entry> updated=new ArrayList<>(entries.size()+1);
        boolean found=false;
        for(Entry e:entries){
            if(original!=null&&e.id==original.id){
                if(found||e.folder||!e.path.equals(original.path)||
                        !NoteWritePolicy.revisionMatches(original,e.id,e.parent,e.name,e.size,e.modified,e.fingerprint))return null;
                updated.add(replacement);found=true;continue;
            }
            if(e.id==replacement.id||(e.parent==replacement.parent&&NoteWritePolicy.sameName(e.name,replacement.name)))return null;
            updated.add(e);
        }
        if(original==null)updated.add(replacement);
        else if(!found)return null;
        return new RemoteVaultCatalog(root,updated,partial);
    }
    List<Entry> notes(){List<Entry> out=new ArrayList<>();for(Entry e:entries)if(e.note()&&!e.archive&&!e.hidden&&!beeImportOnly(e))out.add(e);out.sort(Comparator.comparingLong((Entry e)->e.modified).reversed().thenComparing(e->e.path));return out;}
    List<Entry> importNotes(){
        List<Entry> out=new ArrayList<>();
        for(Entry e:entries)if(importSearchCandidate(e))out.add(e);
        out.sort(Comparator.comparingLong((Entry e)->e.modified).reversed().thenComparing(e->e.path));
        return out;
    }
    List<Entry> folders(){List<Entry> out=new ArrayList<>();for(Entry e:entries)if(e.folder&&!e.archive&&!e.hidden&&!beeImportOnly(e))out.add(e);out.sort(Comparator.comparing(e->e.path.toLowerCase(Locale.ROOT)));return out;}
    List<Entry> children(long parent,boolean archive){
        List<Entry> out=new ArrayList<>();for(Entry e:entries)if(e.parent==parent&&!e.hidden&&e.archive==archive&&(archive||!beeImportOnly(e)))out.add(e);
        out.sort(Comparator.comparing((Entry e)->!e.folder).thenComparing(e->e.name.toLowerCase(Locale.ROOT)));return out;
    }
    List<Entry> search(String query){
        String q=query.trim().toLowerCase(Locale.ROOT);List<Entry> out=new ArrayList<>();
        for(Entry e:notes())if((e.path+" "+e.name).toLowerCase(Locale.ROOT).contains(q))out.add(e);return out;
    }
    int noteCount(long folder){return counts.getOrDefault(folder,0);}
    static boolean hiddenName(String name){return name.startsWith(".");}
    static boolean archiveName(String name){return "Media Archive".equalsIgnoreCase(name.trim());}
    static String timestampDay(long value){
        if(value<=0)return "";
        try{return Instant.ofEpochSecond(value).atZone(ZoneId.systemDefault()).toLocalDate().toString();}catch(Exception e){return "";}
    }
    static String segment(String s){return s.replaceFirst("^\\d{2}\\s+","").trim().toLowerCase(Locale.ROOT);}
    static boolean pathHas(Entry e,String... names){
        String[] parts=e.path.split("/");for(int i=0;i<parts.length-1;i++)for(String n:names)if(segment(parts[i]).equals(n))return true;return false;
    }
    // The existing archive layout is 11 Imports/Bee/<type>/... .
    // Match exact normalized folder segments, not incidental filenames or regular Tasks/Bee.
    static boolean beeArchive(Entry e){
        String[] parts=e.path.split("/");
        return parts.length>=2&&segment(parts[0]).equals("imports")&&segment(parts[1]).equals("bee");
    }
    static boolean beeJournal(Entry e){
        String[] parts=e.path.split("/");
        return beeArchive(e)&&parts.length>=3&&segment(parts[2]).equals("journals")&&(e.folder||parts.length>=4);
    }
    static boolean beeImportOnly(Entry e){
        // Preserve the shared parent folder for the regular journal subtree. All
        // other raw Bee records (including unknown future categories) are import-only.
        return beeArchive(e)&&!(e.folder&&e.path.split("/").length==2)&&!beeJournal(e);
    }
    static boolean importSearchCandidate(Entry e){
        return e.note()&&!e.archive&&!e.hidden&&beeImportOnly(e);
    }
    static boolean dashboardCandidate(Entry e){
        return e.note()&&!e.archive&&!e.hidden&&!e.name.toLowerCase(Locale.ROOT).startsWith("template -")
            &&!pathHas(e,"imports","attachments","archive","system");
    }
    static boolean contentSearchCandidate(Entry e){
        return e.note()&&!e.archive&&!e.hidden&&!beeImportOnly(e)&&!pathHas(e,"system","attachments","archive");
    }
    static boolean contentMatches(String raw,String query){
        String q=query.trim().toLowerCase(Locale.ROOT);
        if(q.isEmpty())return false;
        Properties p=properties(raw);
        return p.valid&&!p.restricted&&normalized(raw).toLowerCase(Locale.ROOT).contains(q);
    }
    static String previewKind(Entry e){
        if(e.folder||e.hidden)return "";
        String name=e.name.toLowerCase(Locale.ROOT);
        if(name.matches(".*\\.(jpg|jpeg|png|webp|gif|heic|heif)$"))return "image";
        if(name.endsWith(".pdf"))return "pdf";
        return "";
    }
    /** Match Obsidian embeds or ordinary Markdown links only to unique files in this vault.
        External URLs, absolute paths and archive items never become implicit reads. */
    List<Entry> linkedMedia(Entry note,String body){
        Set<Long> seen=new HashSet<>();List<Entry> out=new ArrayList<>();
        Matcher links=Pattern.compile("!?\\[\\[([^\\]\\n]+)\\]\\]|!?\\[[^\\]\\n]*\\]\\(([^)\\n]+)\\)").matcher(body);
        while(links.find()&&out.size()<30){
            String raw=links.group(1)!=null?links.group(1).split("\\|",2)[0]:links.group(2).trim();
            if(raw.startsWith("<")&&raw.endsWith(">"))raw=raw.substring(1,raw.length()-1);
            try{raw=java.net.URLDecoder.decode(raw.replace("+","%2B"),java.nio.charset.StandardCharsets.UTF_8.name());}catch(Exception ignored){continue;}
            raw=raw.trim();
            if(raw.isEmpty()||raw.startsWith("/")||raw.contains(":")||raw.contains("\\")||raw.contains("#")||raw.contains("?"))continue;
            String relative=note.path.contains("/")?note.path.substring(0,note.path.lastIndexOf('/')+1)+raw:raw;
            Entry match=null;int best=0;boolean duplicate=false;
            for(Entry e:entries){
                if(e.archive||e.hidden||beeImportOnly(e)||previewKind(e).isEmpty())continue;
                int rank=e.path.equals(raw)||e.path.equals(relative)?2:(!raw.contains("/")&&e.name.equals(raw)?1:0);
                if(rank>best){best=rank;match=e;duplicate=false;}
                else if(rank>0&&rank==best&&match!=null&&match.id!=e.id)duplicate=true;
            }
            if(match!=null&&!duplicate&&seen.add(match.id))out.add(match);
        }
        return out;
    }
    static boolean taskHint(Entry e){return pathHas(e,"tasks","todos","to-dos");}
    static boolean journalHint(Entry e){return pathHas(e,"memory","memories","journal","journals");}
    static final class Properties {
        final String title,type,status,created,updated,due,scheduled,occurred,completed,privacy,source,sourceId;
        final boolean valid,restricted;
        final int bodyOffset;
        Properties(Map<String,String> p,boolean valid,boolean restricted,int offset){
            this.valid=valid;this.restricted=restricted;bodyOffset=offset;
            title=p.getOrDefault("title","");type=p.getOrDefault("type","").toLowerCase(Locale.ROOT);
            status=p.getOrDefault("status","").toLowerCase(Locale.ROOT);privacy=p.getOrDefault("privacy","");source=p.getOrDefault("source","");sourceId=p.getOrDefault("source_id","");
            created=date(p.get("created"));updated=date(p.get("updated"));due=date(p.get("due"));scheduled=date(p.get("scheduled"));
            occurred=date(p.get("occurred_on"));completed=date(p.get("completed_on"));
        }
        boolean openTask(){return valid&&!restricted&&"task".equals(type)&&completed.isEmpty()&&!Arrays.asList("done","completed","cancelled","canceled","archived").contains(status);}
        boolean memory(){return valid&&!restricted&&"memory".equals(type);}
        boolean today(String day){return valid&&!restricted&&(day.equals(created)||day.equals(updated)||day.equals(occurred)||day.equals(completed)||day.equals(due)||day.equals(scheduled));}
    }
    private static String date(String s){if(s==null||!s.matches("\\d{4}-\\d{2}-\\d{2}"))return "";try{return LocalDate.parse(s).toString();}catch(Exception e){return "";}}
    private static final Pattern FRONT=Pattern.compile("^---[ \\t]*\\n([\\s\\S]*?)\\n---[ \\t]*(?:\\n|$)");
    private static final Set<String> KEYS=new HashSet<>(Arrays.asList("title","type","status","created","updated","due","scheduled","occurred_on","completed_on","privacy","source","source_id"));
    static String normalized(String body){return body.replaceFirst("^\\uFEFF","").replace("\r\n","\n");}
    /** Parse only the scalar Properties subset used by the existing website. */
    static Properties properties(String input){
        String body=normalized(input);Map<String,String> vals=new HashMap<>();Matcher m=FRONT.matcher(body);
        if(!m.find()){
            boolean looksLikeFront=body.matches("(?s)^---[ \\t]*\\n.*");
            return new Properties(vals,!looksLikeFront,looksLikeFront,0);
        }
        boolean ambiguous=false;Set<String> seen=new HashSet<>();
        for(String line:m.group(1).split("\n")){
            Matcher kv=Pattern.compile("^([a-z_]+):[ \\t]*(.*)$").matcher(line);if(!kv.matches()||!KEYS.contains(kv.group(1)))continue;
            String key=kv.group(1);if(!seen.add(key)){vals.remove(key);if(Arrays.asList("type","status","privacy","source","source_id").contains(key))ambiguous=true;continue;}
            String val=scalar(kv.group(2));
            if((key.equals("source")||key.equals("source_id"))&&val.isEmpty()&&!kv.group(2).trim().isEmpty())ambiguous=true;
            vals.put(key,val);
        }
        String privacy=vals.getOrDefault("privacy","");
        boolean restricted=ambiguous||(seen.contains("privacy")&&privacy.isEmpty())||"restricted".equalsIgnoreCase(privacy);
        return new Properties(vals,!ambiguous,restricted,m.end());
    }
    static String scalar(String raw){
        String s=raw.trim();if(s.isEmpty()||s.equals("~")||s.equalsIgnoreCase("null"))return "";
        if(s.charAt(0)=='"'){
            int end=-1;boolean escape=false;
            for(int i=1;i<s.length();i++){char c=s.charAt(i);if(escape){escape=false;continue;}if(c==92){escape=true;continue;}if(c=='"'){end=i;break;}}
            if(end<0)return "";String rest=s.substring(end+1).trim();if(!rest.isEmpty()&&!rest.startsWith("#"))return "";
            try{return (String)new org.json.JSONTokener(s.substring(0,end+1)).nextValue();}catch(Exception e){return "";}
        }
        if(s.charAt(0)=='\''){
            Matcher m=Pattern.compile("^'((?:[^']|'')*)'(?:\\s+#.*)?$").matcher(s);
            return m.matches()?m.group(1).replace("''","'"):"";
        }
        if("[\\]{|>&*!".indexOf(s.charAt(0))>=0)return "";
        return s.replaceFirst("\\s+#.*$","").trim();
    }
}
