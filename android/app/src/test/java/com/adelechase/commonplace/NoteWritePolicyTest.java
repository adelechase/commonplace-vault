package com.adelechase.commonplace;

import org.junit.Test;
import static org.junit.Assert.*;

public class NoteWritePolicyTest {
    @Test public void namesAndPaths() {
        assertEquals("A new note",NoteWritePolicy.newTitle(" A new note.md "));
        assertTrue(NoteWritePolicy.sameName("Cafe\u0301.md","Café.MD"));
        for (String name:new String[]{"", "../bad","a/b","a\\b",".hidden","a?b","b\nc","x\u202e"}) {
            try { NoteWritePolicy.newTitle(name); fail(name); } catch(IllegalArgumentException expected) {}
        }
        assertFalse(NoteWritePolicy.allowedFolderSegment("11 Imports"));
        assertFalse(NoteWritePolicy.allowedFolderSegment("Media Archive"));
        assertFalse(NoteWritePolicy.allowedFolderSegment("99 System"));
        assertTrue(NoteWritePolicy.allowedFolderSegment("05 Projects"));
    }
    @Test public void utf8AndLimit() throws Exception {
        String original="\uFEFF---\r\ntitle: \"Hello\"\r\n---\r\n# Body\r\n";
        assertEquals(original,NoteWritePolicy.decode(NoteWritePolicy.checkedBytes(original)));
        try { NoteWritePolicy.decode(new byte[]{(byte)0xc0,(byte)0xaf});fail(); }
        catch(java.nio.charset.CharacterCodingException expected) {}
        try { NoteWritePolicy.checkedBytes("x".repeat(NoteWritePolicy.MAX_BYTES+1));fail(); }
        catch(IllegalArgumentException expected) {}
        assertEquals("Body",NoteWritePolicy.newMarkdown("Title","Body"));
    }
    @Test public void onlySameRevision() {
        RemoteVaultCatalog.Entry e=new RemoteVaultCatalog.Entry(1,2,"a.md","05 Projects/a.md",false,42,123,1,false,false,"abc");
        assertTrue(NoteWritePolicy.editable(e));
        assertTrue(NoteWritePolicy.revisionMatches(e,1,2,"a.md",42,123,"abc"));
        assertFalse(NoteWritePolicy.revisionMatches(e,3,2,"a.md",42,123,"abc"));
        assertFalse(NoteWritePolicy.revisionMatches(e,1,2,"a.md",42,123,"changed"));
        assertFalse(NoteWritePolicy.revisionMatches(e,1,3,"a.md",42,123,"abc"));
        assertFalse(NoteWritePolicy.editable(new RemoteVaultCatalog.Entry(1,2,"a.md","11 Imports/a.md",false,42,123,1,false,false,"abc")));
    }
}
