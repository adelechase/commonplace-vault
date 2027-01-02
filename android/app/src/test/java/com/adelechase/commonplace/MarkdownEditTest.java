package com.adelechase.commonplace;
import org.junit.Test;
import static org.junit.Assert.*;
public class MarkdownEditTest {
 @Test public void inlineToggleAndCursor(){
   var c=MarkdownEdit.inline("a word z",2,6,"**");assertEquals("a **word** z",c.apply("a word z"));
   assertEquals("a word z",MarkdownEdit.inline(c.apply("a word z"),c.start,c.end,"**").apply(c.apply("a word z")));
   assertEquals("****",MarkdownEdit.inline("",0,0,"**").apply(""));
 }
 @Test public void sixHeadingCycle(){
   String s="text";for(int i=1;i<=6;i++){s=MarkdownEdit.heading(s,0,s.length()).apply(s);assertEquals("######".substring(0,i)+" text",s);}
   assertEquals("# text",MarkdownEdit.heading(s,1,1).apply(s));
 }
 @Test public void selectionPreservesNeighbors(){
   assertEquals("before\n- [ ] first\n- [ ] second\nafter",MarkdownEdit.block("before\nfirst\nsecond\nafter",7,19,"- [ ] ").apply("before\nfirst\nsecond\nafter"));
   assertEquals("before\n# first\nsecond",MarkdownEdit.heading("before\nfirst\nsecond",7,12).apply("before\nfirst\nsecond"));
 }
 @Test public void metadataPrefixIsExact(){
   String p="\uFEFF---\r\ntitle: Test\r\ncustom: [[hello]]\r\n---\r\n";String s=p+"# body\r\n";
   assertEquals(p.length(),MarkdownEdit.propertiesEnd(s));assertEquals(0,MarkdownEdit.propertiesEnd("---\nmalformed"));
 }
}
