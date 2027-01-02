package com.adelechase.commonplace;

import org.junit.Test;
import static org.junit.Assert.*;
import java.util.*;

public class RemoteVaultCatalogTest {
    private RemoteVaultCatalog.Entry e(long id,long parent,String name,String path,boolean folder,boolean archive){
        return new RemoteVaultCatalog.Entry(id,parent,name,path,folder,20,1767260000,1767260000,archive,false);
    }
    @Test public void exactHandlesAndMetadataSearchKeepArchiveSeparate(){
        RemoteVaultCatalog c=new RemoteVaultCatalog(1,Arrays.asList(
            e(2,1,"A","A",true,false),e(3,1,"A","A",true,false),
            e(4,2,"Note.md","A/Note.md",false,false),e(5,3,"Note.md","A/Note.md",false,false),
            e(6,1,"Media Archive","Media Archive",true,true),
            e(7,6,"Secret.md","Media Archive/Secret.md",false,true),
            e(8,1,"Root.txt","Root.txt",false,false)),false);
        assertEquals(3,c.notes().size());assertEquals(2,c.folders().size());
        assertEquals(2,c.search("note").size());assertTrue(c.search("secret").isEmpty());
        assertEquals(1,c.noteCount(2));assertEquals(1,c.noteCount(3));assertEquals(3,c.noteCount(1));
        assertEquals(1,c.children(2,false).size());assertEquals(1,c.children(6,true).size());
        assertTrue(RemoteVaultCatalog.archiveName("Media Archive"));
        assertFalse(RemoteVaultCatalog.archiveName("Media archive notes"));
    }
    @Test public void propertiesUnderstandCommonplaceScalarsAndDates(){
        RemoteVaultCatalog.Properties p=RemoteVaultCatalog.properties("\uFEFF---\r\ntype: task\r\ntitle: \"A useful note\"\r\ncreated: 2027-01-01\r\nstatus: next\r\ndue: 2027-01-02\r\nprivacy: personal\r\n---\r\n# A useful note\r\n");
        assertTrue(p.valid);assertTrue(p.openTask());assertFalse(p.restricted);assertEquals("A useful note",p.title);
        assertEquals("2027-01-02",p.due);assertTrue(p.today("2027-01-01"));
        assertTrue(RemoteVaultCatalog.properties("---\ntype: memory\nprivacy: personal\n---\nbody").memory());
    }
    @Test public void restrictedOrAmbiguousPropertiesNeverBecomeDashboardTasks(){
        assertFalse(RemoteVaultCatalog.properties("---\ntype: task\nprivacy: restricted\n---\n").openTask());
        assertTrue(RemoteVaultCatalog.properties("---\ntype: task\nprivacy: personal\nprivacy: restricted\n---\n").restricted);
        assertTrue(RemoteVaultCatalog.properties("---\ntype: task\nprivacy: personal").restricted);
        assertFalse(RemoteVaultCatalog.properties("---\ntype: task\nstatus: done\n---\n").openTask());
    }
    @Test public void folderNamesAreOnlyHintsNotRequired(){
        RemoteVaultCatalog.Entry arbitrary=e(3,1,"Task.md","Unexpected/Task.md",false,false);
        assertTrue(RemoteVaultCatalog.dashboardCandidate(arbitrary));assertFalse(RemoteVaultCatalog.taskHint(arbitrary));
        assertTrue(RemoteVaultCatalog.taskHint(e(4,1,"Note.md","04 Tasks/Note.md",false,false)));
        assertFalse(RemoteVaultCatalog.dashboardCandidate(e(5,1,"Private.md","11 Imports/Bee/Private.md",false,false)));
    }
    @Test public void searchesBeeTextButNotRestrictedOrArchive(){
        assertFalse(RemoteVaultCatalog.contentSearchCandidate(e(11,2,"Bee.md","11 Imports/Bee/Bee.md",false,false)));
        assertTrue(RemoteVaultCatalog.importSearchCandidate(e(11,2,"Bee.md","11 Imports/Bee/Bee.md",false,false)));
        assertFalse(RemoteVaultCatalog.contentSearchCandidate(e(12,2,"Bee.md","Media Archive/Bee.md",false,true)));
        assertFalse(RemoteVaultCatalog.contentSearchCandidate(e(13,2,"config.md","02 System/config.md",false,false)));
        assertTrue(RemoteVaultCatalog.contentMatches("---\ntype: memory\nprivacy: personal\n---\nPottery wheel", "POTTERY"));
        assertFalse(RemoteVaultCatalog.contentMatches("---\nprivacy: restricted\n---\nPottery wheel", "pottery"));
        assertFalse(RemoteVaultCatalog.contentMatches("Pottery wheel", " "));
    }
    @Test public void importAndRegularLibraryAreMutuallyExclusive(){
        var journal=e(5,4,"Journal.md","11 Imports/Bee/Journals/Journal.md",false,false);
        var fact=e(7,6,"Fact.md","11 Imports/Bee/Facts/Fact.md",false,false);
        var conversation=e(9,8,"Conversation.md","11 Imports/Bee/Conversations/Conversation.md",false,false);
        var summary=e(10,3,"Summary.md","11 Imports/Bee/Daily Summaries/Summary.md",false,false);
        var insight=e(11,3,"Insight.md","11 Imports/Bee/Insights/Insight.md",false,false);
        var rawTodo=e(12,3,"Todo.md","11 Imports/Bee/Todos/Todo.md",false,false);
        var task=e(13,1,"Bee todo id.md","04 Tasks/Bee/Bee todo id.md",false,false);
        var note=e(14,1,"Facts about bees.md","Notes/Facts about bees.md",false,false);
        var c=new RemoteVaultCatalog(1,Arrays.asList(
            e(2,1,"11 Imports","11 Imports",true,false),e(3,2,"Bee","11 Imports/Bee",true,false),
            e(4,3,"Journals","11 Imports/Bee/Journals",true,false),e(6,3,"Facts","11 Imports/Bee/Facts",true,false),
            e(8,3,"Conversations","11 Imports/Bee/Conversations",true,false),
            journal,fact,conversation,summary,insight,rawTodo,task,note),false);
        assertEquals(Set.of(journal,task,note),new HashSet<>(c.notes()));
        assertEquals(Set.of(fact,conversation,summary,insight,rawTodo),new HashSet<>(c.importNotes()));
        assertEquals(3,c.noteCount(1));assertEquals(1,c.noteCount(3));
        assertEquals(1,c.children(3,false).size());
        assertTrue(c.folders().stream().noneMatch(x->x.id==6||x.id==8));
        assertTrue(c.search("conversation").isEmpty());
        assertTrue(RemoteVaultCatalog.contentSearchCandidate(journal));
        assertTrue(RemoteVaultCatalog.contentSearchCandidate(task));
        assertFalse(RemoteVaultCatalog.importSearchCandidate(journal));
        for(var entry:c.importNotes()){
            assertFalse(RemoteVaultCatalog.contentSearchCandidate(entry));
            assertTrue(RemoteVaultCatalog.importSearchCandidate(entry));
        }
    }
    private RemoteVaultCatalog.Entry saved(long id,long parent,String name,String path,String fingerprint,long modified){
        return new RemoteVaultCatalog.Entry(id,parent,name,path,false,23,modified,1767260000,false,false,fingerprint);
    }
    @Test public void verifiedNewNoteAddsOnlyOneEntryAndPreservesOtherMetadata(){
        var folder=e(2,1,"Notes","Notes",true,false);
        var existing=saved(3,2,"Old.md","Notes/Old.md","old",1767260000);
        var archive=e(4,1,"Media Archive","Media Archive",true,true);
        var c=new RemoteVaultCatalog(1,Arrays.asList(folder,existing,archive),true);
        var added=saved(5,2,"New.md","Notes/New.md","new",1767260001);
        var updated=c.withSavedNote(null,added);
        assertNotNull(updated);assertEquals(1,updated.root);assertTrue(updated.partial);
        assertEquals(4,updated.entries.size());assertSame(existing,updated.entries.get(1));
        assertSame(archive,updated.entries.get(2));
        assertEquals(2,updated.noteCount(2));assertEquals(2,updated.noteCount(1));
        assertEquals(Arrays.asList(added,existing),updated.notes());
        assertEquals(Arrays.asList(added),updated.search("New.md"));
        assertEquals(3,c.entries.size()); // no mutation of old snapshot
        var root=saved(6,1,"Root.md","Root.md","root",1767260002);
        assertEquals(3,updated.withSavedNote(null,root).noteCount(1));
    }
    @Test public void verifiedNewVersionReplacesOldHandleAndKeepsFolderCount(){
        var folder=e(2,1,"Notes","Notes",true,false);
        var original=saved(3,2,"Note.md","Notes/Note.md","before",1767260000);
        var unrelated=saved(4,2,"Other.md","Notes/Other.md","other",1767260001);
        var c=new RemoteVaultCatalog(1,Arrays.asList(folder,original,unrelated),false);
        var replacement=saved(5,2,"Note.md","Notes/Note.md","after",1767260002);
        var updated=c.withSavedNote(original,replacement);
        assertNotNull(updated);assertEquals(3,updated.entries.size());
        assertSame(unrelated,updated.entries.get(2));
        assertEquals(2,updated.noteCount(1));assertEquals(2,updated.noteCount(2));
        assertEquals(Arrays.asList(replacement),updated.search("Note.md"));
        assertFalse(updated.entries.stream().anyMatch(n->n.id==original.id));
        assertSame(original,c.entries.get(1));
    }
    @Test public void ambiguousOrStaleSnapshotRequiresRefresh(){
        var folder=e(2,1,"Notes","Notes",true,false);
        var original=saved(3,2,"Note.md","Notes/Note.md","before",1767260000);
        var unrelated=saved(4,2,"Other.md","Notes/Other.md","other",1767260001);
        var c=new RemoteVaultCatalog(1,Arrays.asList(folder,original,unrelated),false);
        assertNull(c.withSavedNote(null,saved(5,2,"NOTE.md","Notes/NOTE.md","new",1767260001)));
        assertNull(c.withSavedNote(null,saved(5,99,"New.md","Missing/New.md","new",1767260001)));
        assertNull(c.withSavedNote(null,saved(5,2,"New.md","Renamed/New.md","new",1767260001)));
        assertNull(c.withSavedNote(null,saved(4,2,"New.md","Notes/New.md","new",1767260001)));
        assertNull(c.withSavedNote(saved(3,2,"Note.md","Notes/Note.md","stale",1767260000),saved(5,2,"Note.md","Notes/Note.md","new",1767260001)));
        assertNull(c.withSavedNote(original,saved(5,1,"Note.md","Note.md","new",1767260001)));
    }
    @Test public void linkedMediaRequiresUniqueScopedFileAndExcludesArchive(){
        RemoteVaultCatalog.Entry note=e(2,1,"Note.md","Notes/Note.md",false,false);
        RemoteVaultCatalog c=new RemoteVaultCatalog(1,Arrays.asList(note,
            e(3,1,"Mug.jpg","Attachments/Mug.jpg",false,false),
            e(4,1,"Mug.jpg","Other/Mug.jpg",false,false),
            e(5,1,"Glaze notes.pdf","Notes/Glaze notes.pdf",false,false),
            e(6,1,"Secret.png","Media Archive/Secret.png",false,true)),false);
        assertEquals("image", RemoteVaultCatalog.previewKind(c.entries.get(1)));
        assertEquals("pdf", RemoteVaultCatalog.previewKind(c.entries.get(3)));
        assertEquals(Arrays.asList(3L,5L), c.linkedMedia(note,"![[Attachments/Mug.jpg]] [glaze](Glaze%20notes.pdf) ![[Mug.jpg]] ![[Secret.png]] [external](https://example.com/mug.jpg)").stream().map(x->x.id).collect(java.util.stream.Collectors.toList()));
    }
}
