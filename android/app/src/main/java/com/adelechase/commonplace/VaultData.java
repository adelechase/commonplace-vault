package com.adelechase.commonplace;

import org.json.*;
import java.util.*;
import java.time.LocalDate;
import java.text.Normalizer;

/** Local-first model. No provider credentials, remote writes or implicit publication. */
final class VaultData {
    // Empty path denotes the vault root, not a folder created by the app.
    static final String ROOT_FOLDER="";
    final List<Entry> notes=new ArrayList<>();
    final List<Book> books=new ArrayList<>();
    final Set<String> folders=new TreeSet<>();
    static final class Entry {
        String id=UUID.randomUUID().toString(), title="", body="", folder=ROOT_FOLDER, kind="Note";
        String date=LocalDate.now().toString();
        long updated=System.currentTimeMillis();
        boolean done=false;
        final List<String> attachments=new ArrayList<>();
        JSONObject toJson() throws JSONException {
            return new JSONObject().put("id",id).put("title",title).put("body",body).put("folder",folder)
                .put("kind",kind).put("date",date).put("updated",updated).put("done",done).put("attachments",new JSONArray(attachments));
        }
        static Entry read(JSONObject o) throws JSONException {
            Entry n=new Entry();n.id=o.getString("id");n.title=o.optString("title");n.body=o.optString("body");
            n.folder=o.optString("folder",ROOT_FOLDER);n.kind=o.optString("kind","Note");n.date=o.optString("date",LocalDate.now().toString());
            n.updated=o.optLong("updated");n.done=o.optBoolean("done");JSONArray a=o.optJSONArray("attachments");
            if(a!=null)for(int i=0;i<a.length();i++)n.attachments.add(a.getString(i));return n;
        }
        String label(){return title.trim().isEmpty()?"Untitled":title.trim();}
    }
    static final class Book {
        String id=UUID.randomUUID().toString(), title="", author="", status="Want to read", start="", finish="", tags="", review="";
        boolean print=false,audio=false,reviewFinished=false;
        int progress=0, ratingQuarters=0;
        long updated=System.currentTimeMillis();
        JSONObject toJson() throws JSONException {
            return new JSONObject().put("id",id).put("title",title).put("author",author).put("status",status)
                .put("start",start).put("finish",finish).put("tags",tags).put("review",review)
                .put("print",print).put("audio",audio).put("reviewFinished",reviewFinished)
                .put("progress",progress).put("ratingQuarters",ratingQuarters).put("updated",updated);
        }
        static Book read(JSONObject o) throws JSONException {
            Book b=new Book();b.id=o.getString("id");b.title=o.optString("title");b.author=o.optString("author");
            b.status=o.optString("status","Want to read");b.start=o.optString("start");b.finish=o.optString("finish");
            b.tags=o.optString("tags");b.review=o.optString("review");b.print=o.optBoolean("print");b.audio=o.optBoolean("audio");
            b.reviewFinished=o.optBoolean("reviewFinished");b.progress=clamp(o.optInt("progress"),0,100);
            b.ratingQuarters=clamp(o.optInt("ratingQuarters"),0,20);b.updated=o.optLong("updated");return b;
        }
        boolean publishReady(){return "Read".equals(status)&&reviewFinished&&!review.trim().isEmpty();}
    }
    static String folderLabel(String path){return ROOT_FOLDER.equals(path)?"Vault root":path;}
    static boolean validFolder(String path){
        if(path==null||path.isEmpty()||path.startsWith("/")||path.endsWith("/")||path.contains("\\")||path.indexOf(0)>=0)return false;
        for(String part:path.split("/",-1))if(part.trim().isEmpty()||part.equals(".")||part.equals(".."))return false;
        return true;
    }
    void rememberFolder(String path){
        if(path.isEmpty())return;
        folders.add(path);
        int slash=path.lastIndexOf('/');
        if(slash>0)rememberFolder(path.substring(0,slash));
    }
    boolean addFolder(String path){
        if(!validFolder(path))return false;
        rememberFolder(path);return true;
    }
    List<String> folderChoices(){
        TreeSet<String> paths=new TreeSet<>(folders);
        for(Entry n:notes)if(!n.folder.isEmpty())paths.add(n.folder);
        paths.remove(ROOT_FOLDER);
        List<String> choices=new ArrayList<>();choices.add(ROOT_FOLDER);choices.addAll(paths);return choices;
    }
    static int clamp(int value,int min,int max){return Math.max(min,Math.min(max,value));}
    static String key(String s){return Normalizer.normalize(s==null?"":s,Normalizer.Form.NFKC).trim().replaceAll("\\s+"," ").toLowerCase(Locale.ROOT);}
    Book duplicate(String title,String author,String currentId){
        if(key(title).isEmpty())return null;
        for(Book b:books)if(!b.id.equals(currentId)&&key(b.title).equals(key(title))&&key(b.author).equals(key(author)))return b;
        return null;
    }
    List<Entry> findNotes(String term,String folder,String kind){
        String q=key(term);
        List<Entry> out=new ArrayList<>();
        for(Entry n:notes)if((folder==null||n.folder.equals(folder))&&(kind==null||n.kind.equals(kind))
            &&(key(n.title+" "+n.body+" "+n.folder).contains(q)))out.add(n);
        out.sort(Comparator.comparingLong((Entry n)->n.updated).reversed());return out;
    }
    List<Book> findBooks(String term,String month,java.time.ZoneId zone){
        List<Book> out=new ArrayList<>();String q=key(term);
        for(Book b:books)if((month==null||java.time.Instant.ofEpochMilli(b.updated).atZone(zone).toLocalDate().toString().startsWith(month))
            &&key(b.title+" "+b.author+" "+b.tags).contains(q))out.add(b);
        out.sort(Comparator.comparingLong((Book b)->b.updated).reversed());return out;
    }
    JSONObject toJson() throws JSONException{
        JSONArray n=new JSONArray(),b=new JSONArray();for(Entry x:notes)n.put(x.toJson());for(Book x:books)b.put(x.toJson());
        return new JSONObject().put("version",1).put("notes",n).put("books",b).put("folders",new JSONArray(folders));
    }
    static VaultData read(JSONObject o)throws JSONException{
        if(o.getInt("version")!=1)throw new JSONException("Unknown vault format");
        VaultData v=new VaultData();JSONArray n=o.getJSONArray("notes"),b=o.getJSONArray("books"),f=o.optJSONArray("folders");
        Set<String> ids=new HashSet<>();
        for(int i=0;i<n.length();i++){Entry e=Entry.read(n.getJSONObject(i));if(!ids.add(e.id))throw new JSONException("Duplicate note id");v.notes.add(e);v.rememberFolder(e.folder);}
        ids.clear();for(int i=0;i<b.length();i++){Book e=Book.read(b.getJSONObject(i));if(!ids.add(e.id))throw new JSONException("Duplicate book id");v.books.add(e);}
        if(f!=null)for(int i=0;i<f.length();i++)v.rememberFolder(f.getString(i));return v;
    }
}
