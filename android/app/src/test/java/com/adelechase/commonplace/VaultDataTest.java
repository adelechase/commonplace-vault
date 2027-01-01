package com.adelechase.commonplace;

import org.junit.Test;
import org.json.JSONObject;
import java.time.ZoneId;
import static org.junit.Assert.*;

public class VaultDataTest {
    @Test public void noteAndReadingMetadataRoundTrip() throws Exception {
        VaultData v=new VaultData();VaultData.Entry e=new VaultData.Entry();e.title="Vessel";e.body="Clay type: stoneware";e.folder="Projects/Pottery";e.attachments.add("content://private/photo");v.notes.add(e);
        VaultData.Book b=new VaultData.Book();b.title="A book";b.author="Author";b.print=true;b.audio=true;b.progress=51;b.ratingQuarters=17;b.review="Private draft";v.books.add(b);
        VaultData copy=VaultData.read(new JSONObject(v.toJson().toString()));
        assertEquals(e.id,copy.notes.get(0).id);assertEquals("content://private/photo",copy.notes.get(0).attachments.get(0));assertEquals(1,copy.findNotes("stoneware",null,null).size());
        assertEquals(17,copy.books.get(0).ratingQuarters);assertEquals(51,copy.books.get(0).progress);assertTrue(copy.books.get(0).print&&copy.books.get(0).audio);
    }
    @Test public void noPredefinedFoldersInNewVault() throws Exception {
        VaultData v=new VaultData();
        assertTrue(v.folders.isEmpty());
        assertEquals(java.util.Collections.singletonList(VaultData.ROOT_FOLDER),v.folderChoices());
        assertEquals(VaultData.ROOT_FOLDER,new VaultData.Entry().folder);
        assertTrue(VaultData.read(v.toJson()).folders.isEmpty());
    }
    @Test public void userFolderHierarchyAndRootNotesRoundTrip() throws Exception {
        VaultData v=new VaultData();assertTrue(v.addFolder("Creative/Sketches"));assertFalse(v.addFolder("../escape"));
        assertFalse(v.addFolder("Bad//Path"));assertFalse(v.addFolder("/absolute"));
        VaultData.Entry note=new VaultData.Entry();note.folder="Creative/Sketches";v.notes.add(note);
        VaultData.Entry root=new VaultData.Entry();root.kind="Memory";v.notes.add(root);
        VaultData copy=VaultData.read(v.toJson());
        assertEquals(java.util.Arrays.asList("","Creative","Creative/Sketches"),copy.folderChoices());
        assertEquals(1,copy.findNotes("",VaultData.ROOT_FOLDER,null).size());
        assertEquals(1,copy.findNotes("",null,"Memory").size());
        assertEquals(1,copy.findNotes("","Creative/Sketches",null).size());
    }
    @Test public void oldStoredFoldersRemainWithoutImplicitDefaults() throws Exception {
        VaultData v=new VaultData();assertTrue(v.addFolder("Inbox"));
        VaultData.Entry e=new VaultData.Entry();e.folder="Journal";e.kind="Memory";v.notes.add(e);
        VaultData copy=VaultData.read(v.toJson());assertTrue(copy.folders.contains("Inbox"));assertTrue(copy.folders.contains("Journal"));
        assertFalse(copy.folders.contains("Projects/Pottery"));assertEquals("Journal",copy.notes.get(0).folder);
    }
    @Test public void searchExcludesMediaArchive() {
        VaultData v=new VaultData();VaultData.Book b=new VaultData.Book();b.title="Hidden book";v.books.add(b);
        assertTrue(v.findNotes("Hidden",null,null).isEmpty());assertEquals(1,v.findBooks("Hidden",null,ZoneId.of("America/New_York")).size());
    }
    @Test public void duplicateReadMatchesNormalizedIdentityButNotOtherAuthors() {
        VaultData v=new VaultData();VaultData.Book b=new VaultData.Book();b.title="The Book";b.author="A Writer";b.status="Read";v.books.add(b);
        assertSame(b,v.duplicate(" the  book ","a writer","new"));assertNull(v.duplicate("The Book","Other",null));assertNull(v.duplicate("The Book","A Writer",b.id));
    }
    @Test public void reviewMustBeFinishedAndRead() {
        VaultData.Book b=new VaultData.Book();b.review="Draft";b.reviewFinished=true;assertFalse(b.publishReady());b.status="Read";assertTrue(b.publishReady());b.reviewFinished=false;assertFalse(b.publishReady());
    }
    @Test public void booksSortedMostRecentlyUpdated() {
        VaultData v=new VaultData();VaultData.Book a=new VaultData.Book(),b=new VaultData.Book();a.updated=2;b.updated=5;v.books.add(a);v.books.add(b);
        assertSame(b,v.findBooks("",null,ZoneId.of("UTC")).get(0));
    }
    @Test public void corruptSchemaRejected() throws Exception {
        try{VaultData.read(new JSONObject().put("version",2));fail("Unknown version accepted");}catch(org.json.JSONException expected){}
    }
}
