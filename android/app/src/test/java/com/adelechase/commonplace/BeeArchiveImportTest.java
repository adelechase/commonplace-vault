package com.adelechase.commonplace;

import org.json.*;
import org.junit.Test;
import java.time.Instant;
import java.io.IOException;
import java.util.*;
import static org.junit.Assert.*;

public class BeeArchiveImportTest {
    private static final Instant NOW=Instant.parse("2027-01-02T14:00:00Z");
    private static JSONObject object(String s)throws JSONException{return new JSONObject(s);}
    static class Checkpoint implements BeeArchiveImport.Store{
        JSONObject s;
        public JSONObject read()throws Exception{return s==null?null:new JSONObject(s.toString());}
        public void save(JSONObject state)throws Exception{s=new JSONObject(state.toString());}
    }
    @Test public void resumesInitialPagesAndChangesWithoutTodoRequests()throws Exception{
        Checkpoint store=new Checkpoint();Map<String,String> saved=new LinkedHashMap<>();List<String> requests=new ArrayList<>();
        BeeArchiveImport.Source source=p->{
            requests.add(p);
            switch(p){
                case "/v1/me":return object("{\"id\":\"a\"}");
                case "/v1/changes":return object("{\"next_cursor\":\"c0\"}");
                case "/v1/facts?limit=20":return object("{\"facts\":[{\"id\":\"f1\"}],\"next_cursor\":\"p2\"}");
                case "/v1/facts?limit=20&cursor=p2":return object("{\"facts\":[{\"id\":\"f2\"}]}");
                case "/v1/conversations?limit=20":return object("{\"conversations\":[{\"id\":\"c1\"}]}");
                case "/v1/facts/f1":return object("{\"id\":\"f1\",\"text\":\"first fact\"}");
                case "/v1/facts/f2":return object("{\"id\":\"f2\",\"text\":\"second fact\"}");
                case "/v1/conversations/c1":return object("{\"conversation\":{\"id\":\"c1\",\"summary\":\"private transcript\"}}");
                case "/v1/changes?cursor=c0":return object("{\"next_cursor\":\"c2\",\"facts\":[\"f1\",\"f1\"],\"conversations\":[],\"todos\":[\"ignore\"]}");
                default:throw new AssertionError(p);
            }
        };
        BeeArchiveImport.Sink sink=(type,note)->{saved.put(type+"/"+note.name,note.body);return BeeArchiveImport.Outcome.CREATED;};
        boolean done=false;
        for(int i=0;i<12&&!done;i++)done=BeeArchiveImport.run("a",source,store,sink,()->true,NOW,1,false);
        assertTrue(done);assertEquals(3,saved.size());assertEquals("c2",store.s.getString("changeCursor"));
        assertFalse(store.s.toString().contains("private transcript"));assertFalse(requests.stream().anyMatch(p->p.contains("todos")));
        int count=requests.size();
        assertTrue(BeeArchiveImport.run("a",source,store,sink,()->true,NOW,1,false));
        assertEquals(count,requests.size());
    }
    @Test public void uncertainSaveDoesNotAdvanceQueue()throws Exception{
        Checkpoint store=new Checkpoint();
        store.s=BeeArchiveImport.fresh("a").put("phase","changes").put("changeCursor","old").put("pendingCursor","new").put("queue",new JSONArray().put(object("{\"id\":\"x\",\"type\":\"facts\"}")));
        BeeArchiveImport.Source source=p->p.equals("/v1/me")?object("{\"id\":\"a\"}"):object("{\"id\":\"x\",\"text\":\"source\"}");
        try{BeeArchiveImport.run("a",source,store,(t,n)->{throw new IOException("uncertain write");},()->true,NOW,1,false);fail();}
        catch(IOException expected){}
        assertEquals("old",store.s.getString("changeCursor"));assertEquals(1,store.s.getJSONArray("queue").length());
        assertTrue(BeeArchiveImport.run("a",source,store,(t,n)->BeeArchiveImport.Outcome.UNCHANGED,()->true,NOW,1,false));
        assertEquals("new",store.s.getString("changeCursor"));
    }
    @Test public void wrongAccountAndWrongRecordNeverWrite()throws Exception{
        Checkpoint store=new Checkpoint();store.s=BeeArchiveImport.fresh("a").put("phase","changes").put("queue",new JSONArray().put(object("{\"id\":\"x\",\"type\":\"facts\"}")));
        try{BeeArchiveImport.run("a",p->object("{\"id\":\"wrong\"}"),store,(t,n)->{fail();return null;},()->true,NOW,1,false);fail();}
        catch(IOException expected){}
        try{BeeArchiveImport.run("a",p->p.endsWith("/me")?object("{\"id\":\"a\"}"):object("{\"id\":\"wrong\"}"),store,(t,n)->{fail();return null;},()->true,NOW,1,false);fail();}
        catch(IOException expected){}
    }
    @Test public void expiredCursorRestartsFullBackfill()throws Exception{
        Checkpoint store=new Checkpoint();store.s=BeeArchiveImport.fresh("a").put("phase","changes").put("changeCursor","old");
        assertFalse(BeeArchiveImport.run("a",p->{if(p.endsWith("/me"))return object("{\"id\":\"a\"}");throw new BeeArchiveImport.Expired();},store,(t,n)->{fail();return null;},()->true,NOW,1,false));
        assertEquals("initial",store.s.getString("phase"));assertFalse(store.s.has("changeCursor"));
    }
    @Test public void canonicalRecordsAndRevisionNamesAreStable()throws Exception{
        JSONObject one=object("{\"id\":\"safe-id\",\"created_at\":\"2027-01-02T12:00:00Z\",\"text\":\"Hello\\nthere\",\"confirmed\":true}");
        JSONObject two=object("{\"confirmed\":true,\"text\":\"Hello\\nthere\",\"created_at\":\"2027-01-02T12:00:00Z\",\"id\":\"safe-id\"}");
        BeeArchiveImport.Note a=BeeArchiveImport.format("facts",one).get(0),b=BeeArchiveImport.format("facts",two).get(0);
        assertEquals(a.body,b.body);assertEquals("Fact safe-id.md",a.name);assertTrue(a.body.contains("privacy: restricted"));
        assertTrue(BeeArchiveImport.isManaged(a.body));assertFalse(BeeArchiveImport.isManaged(a.body.replace("Hello","Edited")));
        assertTrue(BeeArchiveImport.validName("facts",BeeArchiveImport.revision(a)));
        assertFalse(BeeArchiveImport.validName("facts","../Fact safe-id.md"));
    }
    @Test public void newDayOnlyAfterFiveEastern()throws Exception{
        JSONObject s=BeeArchiveImport.fresh("a").put("phase","idle").put("completedDay","2027-01-01");
        assertFalse(BeeArchiveImport.due(s,Instant.parse("2027-01-02T09:59:00Z")));
        assertTrue(BeeArchiveImport.due(s,Instant.parse("2027-01-02T10:00:00Z")));
    }
}
