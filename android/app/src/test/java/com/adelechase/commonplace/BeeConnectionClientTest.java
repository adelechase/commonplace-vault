package com.adelechase.commonplace;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;
public class BeeConnectionClientTest {
    @Test public void profileRequiresSafeIdentifier()throws Exception{
        assertEquals("owner",new BeeConnectionClient(()->new JSONObject().put("id","owner")).profile());
        assertThrows(Exception.class,()->new BeeConnectionClient(()->new JSONObject().put("id","../other")).profile());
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
}
