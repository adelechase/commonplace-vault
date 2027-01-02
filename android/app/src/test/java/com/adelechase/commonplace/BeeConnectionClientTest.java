package com.adelechase.commonplace;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;
public class BeeConnectionClientTest {
    @Test public void profileRequiresSafeIdentifier()throws Exception{
        assertEquals("owner",new BeeConnectionClient((method,path,body)->new JSONObject().put("id","owner")).profile());
        assertThrows(Exception.class,()->new BeeConnectionClient((method,path,body)->new JSONObject().put("id","../other")).profile());
        assertThrows(Exception.class,()->BeeConnectionClient.direct("bad token"));
    }
    @Test public void archivedTaskDatesCanBeEditedWithoutChangingStatusOrBody(){
        String raw="---\ntype: task\nstatus: next\ncreated: 2027-01-01\nscheduled: 2027-01-03\nsource: bee\nsource_id: id1\nprivacy: personal\n---\n# Example\n";
        String changed=TaskMarkdown.beeDue(raw,"id1","2027-01-04","2027-01-02");
        assertTrue(changed.contains("status: next\n"));assertTrue(changed.contains("scheduled: 2027-01-03\n"));assertTrue(changed.contains("created: 2027-01-01\n"));
        assertTrue(changed.contains("due: 2027-01-04"));
        assertTrue(changed.endsWith("# Example\n"));
        assertThrows(IllegalArgumentException.class,()->TaskMarkdown.complete(raw,true,"2027-01-03"));
        assertThrows(IllegalArgumentException.class,()->TaskMarkdown.beeDue(raw,"wrong","","2027-01-03"));
    }
    @Test public void historicalBeeTaskMirrorRetainsLinkAfterConfirmedCompletionAndReopening(){
        String raw="---\ntype: task\nstatus: \"next\" # keep\ncreated: 2027-01-01\nscheduled: 2027-01-01\ndue: 2027-01-04\nsource: bee\nsource_id: \"id1\"\nprivacy: personal\n---\n# Example\n";
        String completed=TaskMarkdown.completeBee(raw,"id1",true,"2027-01-02");
        var p=RemoteVaultCatalog.properties(completed);
        assertEquals("done",p.status);assertEquals("2027-01-02",p.completed);
        assertEquals("bee",p.source);assertEquals("id1",p.sourceId);
        assertFalse(p.openTask());
        assertTrue(completed.contains("status: done # keep\n"));
        assertTrue(completed.contains("due: 2027-01-04\n"));
        assertTrue(completed.endsWith("# Example\n"));
        String reopened=TaskMarkdown.completeBee(completed,"id1",false,"2027-01-03");
        assertTrue(RemoteVaultCatalog.properties(reopened).openTask());
        assertEquals("bee",RemoteVaultCatalog.properties(reopened).source);
        assertEquals("",RemoteVaultCatalog.properties(reopened).completed);
        assertThrows(IllegalArgumentException.class,()->TaskMarkdown.completeBee(raw,"wrong",true,"2027-01-02"));
        assertThrows(IllegalArgumentException.class,()->TaskMarkdown.completeBee(raw.replace("privacy: personal","privacy: restricted"),"id1",true,"2027-01-02"));
    }
    @Test public void explicitCompletionOnlyWritesBooleanAndConfirmsProvider()throws Exception{
        var calls=new java.util.ArrayList<String>();boolean[] status={false};int[] puts={0};
        BeeConnectionClient client=new BeeConnectionClient((method,path,body)->{
            calls.add(method+" "+path);
            if(path.equals("/v1/me"))return new JSONObject().put("id","owner");
            assertEquals("/v1/todos/id1",path);
            if(method.equals("PUT")){
                assertEquals(1,body.length());assertTrue(body.get("completed") instanceof Boolean);
                status[0]=body.getBoolean("completed");puts[0]++;
                throw new java.io.IOException("Lost response");
            }
            return new JSONObject().put("id","id1").put("completed",status[0]);
        });
        client.setCompleted("owner","id1",true);
        assertTrue(status[0]);assertEquals(1,puts[0]);
        assertEquals("GET /v1/todos/id1",calls.get(calls.size()-1));
        client.setCompleted("owner","id1",true);assertEquals(1,puts[0]);
        client.setCompleted("owner","id1",false);assertFalse(status[0]);assertEquals(2,puts[0]);
        assertThrows(Exception.class,()->client.setCompleted("wrong","id1",true));
        assertEquals(2,puts[0]);
        assertFalse(calls.stream().anyMatch(x->x.endsWith("/v1/todos")));
    }
    @Test public void wrongTaskIdentityOrUnconfirmedStatusIsRejected()throws Exception{
        BeeConnectionClient wrong=new BeeConnectionClient((method,path,body)->{
            if(path.equals("/v1/me"))return new JSONObject().put("id","owner");
            assertEquals("GET",method);
            return new JSONObject().put("id","other").put("completed",false);
        });
        assertThrows(Exception.class,()->wrong.setCompleted("owner","id1",true));
        BeeConnectionClient unconfirmed=new BeeConnectionClient((method,path,body)->{
            if(path.equals("/v1/me"))return new JSONObject().put("id","owner");
            return new JSONObject().put("id","id1").put("completed",false);
        });
        assertThrows(Exception.class,()->unconfirmed.setCompleted("owner","id1",true));
    }
}
