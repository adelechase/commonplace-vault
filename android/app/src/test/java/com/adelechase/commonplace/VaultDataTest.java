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
