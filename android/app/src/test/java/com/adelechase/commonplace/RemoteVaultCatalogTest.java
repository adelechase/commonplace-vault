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
        assertTrue(RemoteVaultCatalog.contentSearchCandidate(e(11,2,"Bee.md","11 Imports/Bee/Bee.md",false,false)));
        assertFalse(RemoteVaultCatalog.contentSearchCandidate(e(12,2,"Bee.md","Media Archive/Bee.md",false,true)));
        assertFalse(RemoteVaultCatalog.contentSearchCandidate(e(13,2,"config.md","02 System/config.md",false,false)));
        assertTrue(RemoteVaultCatalog.contentMatches("---\ntype: memory\nprivacy: personal\n---\nPottery wheel", "POTTERY"));
        assertFalse(RemoteVaultCatalog.contentMatches("---\nprivacy: restricted\n---\nPottery wheel", "pottery"));
        assertFalse(RemoteVaultCatalog.contentMatches("Pottery wheel", " "));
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
