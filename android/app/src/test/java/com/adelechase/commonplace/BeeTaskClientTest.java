package com.adelechase.commonplace;
import java.util.*;
import org.json.*;
import org.junit.Test;
import static org.junit.Assert.*;
public class BeeTaskClientTest {
 private JSONObject todo(String id,boolean done)throws Exception{return new JSONObject().put("id",id).put("text","Synthetic task").put("completed",done);}
 @Test public void listDeduplicatesAndChecksAccount()throws Exception{
   List<String> p=new ArrayList<>();
   BeeTaskClient c=new BeeTaskClient((m,path,b)->{p.add(path);if(path.equals("/v1/me"))return new JSONObject().put("id","owner");
     if(path.contains("cursor="))return new JSONObject().put("todos",new JSONArray().put(todo("one",true)).put(todo("two",false)));
     return new JSONObject().put("todos",new JSONArray().put(todo("one",false))).put("next_cursor","next +?");});
   var result=c.list("owner");assertEquals(2,result.items.size());assertTrue(result.items.get(0).completed);assertFalse(result.partial);
   assertTrue(p.get(2).contains("next+%2B%3F"));assertThrows(Exception.class,()->c.list("other"));
 }
 @Test public void mirrorPreservesLocalDatesAndRejectsWrongId()throws Exception{
   BeeTaskClient.Todo t=new BeeTaskClient.Todo("id1","Private synthetic task",false,"2027-01-02");
   String raw=TaskMarkdown.beeNote(t,"2027-01-02");
   assertTrue(TaskMarkdown.beeLinked(RemoteVaultCatalog.properties(raw),"id1"));
   String dates=TaskMarkdown.beeDates(raw,"id1","2027-01-03","2027-01-04","2027-01-02");
   String done=TaskMarkdown.beeStatus(dates,"id1",true,"2027-01-03");
   assertTrue(done.contains("due: 2027-01-04"));assertTrue(done.contains("status: done"));
   assertThrows(IllegalArgumentException.class,()->TaskMarkdown.beeStatus(raw,"wrong",true,"2027-01-03"));
 }
 @Test public void completeOnlyAndVerifyLostResponse()throws Exception{
   boolean[] done={false};int[] writes={0};
   BeeTaskClient c=new BeeTaskClient((m,path,b)->{if(path.equals("/v1/me"))return new JSONObject().put("id","owner");
     if(m.equals("PUT")){assertEquals(1,b.length());assertTrue(b.getBoolean("completed"));done[0]=true;writes[0]++;throw new java.io.IOException("response lost");}
     return todo("x",done[0]);});
   assertTrue(c.setCompleted("owner","x",true).completed);assertEquals(1,writes[0]);assertTrue(c.setCompleted("owner","x",true).completed);assertEquals(1,writes[0]);
 }
}
