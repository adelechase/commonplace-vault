package com.adelechase.commonplace;
import org.junit.Test;
import static org.junit.Assert.*;
public class TaskMarkdownTest {
 @Test public void createDatesAndEscapeTitle(){
   String raw=TaskMarkdown.newTask("Read [book] / check","2027-01-05","2027-01-02");
   var p=RemoteVaultCatalog.properties(raw);
   assertEquals("task",p.type);assertEquals("Read [book] / check",p.title);
   assertEquals("2027-01-02",p.created);assertEquals("2027-01-02",p.scheduled);assertEquals("2027-01-05",p.due);assertTrue(p.openTask());
   assertEquals("2027-01-01",RemoteVaultCatalog.properties(TaskMarkdown.newTask("Overdue","2027-01-01","2027-01-02")).due);
   assertEquals("",RemoteVaultCatalog.properties(TaskMarkdown.newTask("No deadline","","2027-01-02")).due);
   assertThrows(IllegalArgumentException.class,()->TaskMarkdown.newTask("Read","2027-02-30","2027-01-02"));
 }
 @Test public void changeOnlyTaskProperties(){
   String raw="\uFEFF---\r\ntype: task\r\nstatus: next # keep\r\ncreated: 2027-01-01\r\nscheduled: 2027-01-09\r\nunknown: hello\r\n---\r\n# My body\r\n[[link]]\n";
   String done=TaskMarkdown.complete(raw,true,"2027-01-02");
   assertTrue(done.contains("status: done # keep\r\n"));assertTrue(done.contains("unknown: hello\r\n"));
   assertTrue(done.endsWith("---\r\n# My body\r\n[[link]]\n"));assertFalse(RemoteVaultCatalog.properties(done).openTask());
   String reopened=TaskMarkdown.complete(done,false,"2027-01-03");assertTrue(RemoteVaultCatalog.properties(reopened).openTask());
   String dates=TaskMarkdown.changeDue(reopened,"2027-01-06","2027-01-03");
   assertTrue(dates.contains("created: 2027-01-01\r\n"));assertTrue(dates.contains("scheduled: 2027-01-09\r\n"));assertTrue(dates.contains("due: 2027-01-06\r\n"));
 }
 @Test public void shownStartDateUsesCreationNotScheduledOrModified(){
   var e=new RemoteVaultCatalog.Entry(1,0,"task.md","Tasks/task.md",false,100,1893456000L,1798848000L,false,false);
   var props=RemoteVaultCatalog.properties("---\ntype: task\ncreated: 2027-01-01\nscheduled: 2027-01-09\n---\n");
   assertEquals("2027-01-01",TaskMarkdown.startDate(props,e));
   assertEquals(RemoteVaultCatalog.timestampDay(e.created),TaskMarkdown.startDate(RemoteVaultCatalog.properties("---\ntype: task\n---\n"),e));
 }
 @Test public void doNotLocallyChangeBeeOrRestrictedTask(){
   String bee="---\ntype: task\nsource: bee\nsource_id: \"abc\"\nstatus: next\n---\nbody\n";
   assertFalse(TaskMarkdown.localEditable(RemoteVaultCatalog.properties(bee)));
   assertThrows(IllegalArgumentException.class,()->TaskMarkdown.complete(bee,true,"2027-01-02"));
   assertThrows(IllegalArgumentException.class,()->TaskMarkdown.complete("---\ntype: task\nprivacy: restricted\n---\n",true,"2027-01-02"));
   assertThrows(IllegalArgumentException.class,()->TaskMarkdown.changeDue("---\ntype: task\ndue: 2027-01-04\ndue: 2027-01-05\n---\n","2027-01-06","2027-01-02"));
 }
 @Test public void legacyManualTaskWithInboxStatusIsToggleable(){
   String raw="---\ntype: task\nsource: manual\nstatus: inbox\nprivacy: personal\n---\n# Task\n";
   assertTrue(TaskMarkdown.localEditable(RemoteVaultCatalog.properties(raw)));
   assertEquals("done",RemoteVaultCatalog.properties(TaskMarkdown.complete(raw,true,"2027-01-02")).status);
   assertFalse(TaskMarkdown.localEditable(RemoteVaultCatalog.properties(raw.replace("inbox","cancelled"))));
 }
}
