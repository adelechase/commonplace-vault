package com.adelechase.commonplace;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Reversible source edits; untouched text, including unknown Obsidian features, stays intact. */
final class MarkdownEdit {
    static final class Change {
        final int from,to,start,end;
        final String replacement;
        Change(int from,int to,String replacement,int start,int end){this.from=from;this.to=to;this.replacement=replacement;this.start=start;this.end=end;}
        String apply(String source){return source.substring(0,from)+replacement+source.substring(to);}
    }
    private static final Pattern HEADING=Pattern.compile("^(#{1,6})[ \\t]+");
    private static final Pattern LIST=Pattern.compile("^(?:[-+*] \\[\\s?\\]|[-+*] \\[[xX]\\]|[-+*]|[0-9]+[.)]|>) +");
    private static int lineStart(String text,int at){return text.lastIndexOf('\n',at-1)+1;}
    private static int lineEnd(String text,int at){int n=text.indexOf('\n',at);return n<0?text.length():n;}
    static Change inline(String text,int a,int b,String mark){
        int s=Math.min(a,b),e=Math.max(a,b);String chosen=text.substring(s,e);
        if(s>=mark.length()&&e+mark.length()<=text.length()&&text.substring(s-mark.length(),s).equals(mark)&&text.substring(e,e+mark.length()).equals(mark))
            return new Change(s-mark.length(),e+mark.length(),chosen,s-mark.length(),e-mark.length());
        if(chosen.length()>=2*mark.length()&&chosen.startsWith(mark)&&chosen.endsWith(mark)){
            String plain=chosen.substring(mark.length(),chosen.length()-mark.length());return new Change(s,e,plain,s,s+plain.length());
        }
        return new Change(s,e,mark+chosen+mark,s+mark.length(),e+mark.length());
    }
    static Change heading(String text,int a,int b){
        int s=Math.min(a,b),e=Math.max(a,b),from=lineStart(text,s),to=lineEnd(text,e>s&&text.charAt(e-1)=='\n'?e-1:e);
        String selected=text.substring(from,to);Matcher first=HEADING.matcher(selected);
        int level=first.find()?first.group(1).length()%6+1:1;
        String prefix="######".substring(0,level)+" ";String[] lines=selected.split("\n",-1);StringBuilder out=new StringBuilder();
        for(int i=0;i<lines.length;i++){if(i>0)out.append('\n');out.append(prefix).append(HEADING.matcher(lines[i]).replaceFirst(""));}
        int caret=from+out.length();return new Change(from,to,out.toString(),caret,caret);
    }
    static Change block(String text,int a,int b,String prefix){
        int s=Math.min(a,b),e=Math.max(a,b),from=lineStart(text,s),to=lineEnd(text,e>s&&text.charAt(e-1)=='\n'?e-1:e);
        String[] lines=text.substring(from,to).split("\n",-1);boolean remove=true;
        for(String line:lines)if(!line.startsWith(prefix))remove=false;
        StringBuilder out=new StringBuilder();
        for(int i=0;i<lines.length;i++){
            if(i>0)out.append('\n');String line=lines[i];
            if(remove)out.append(line.substring(prefix.length()));else out.append(prefix.equals("1. ")?(i+1)+". ":prefix).append(LIST.matcher(line).replaceFirst(""));
        }
        int caret=from+out.length();return new Change(from,to,out.toString(),caret,caret);
    }
    static Change insert(String text,int a,int b,String value,int caret){
        int s=Math.min(a,b),e=Math.max(a,b);return new Change(s,e,value,s+caret,s+caret);
    }
    /** Preserve the original BOM/YAML delimiters/newlines without parsing or rewriting YAML. */
    static int propertiesEnd(String text){
        int offset=text.startsWith("\uFEFF")?1:0;int end=text.indexOf('\n',offset);
        if(end<0||!text.substring(offset,end).trim().equals("---"))return offset;
        int pos=end+1;
        while(pos<text.length()){
            int next=text.indexOf('\n',pos);if(next<0)next=text.length();
            if(text.substring(pos,next).trim().equals("---"))return Math.min(next+1,text.length());
            pos=next+1;
        }
        return offset;
    }
    private MarkdownEdit(){}
}
