package com.adelechase.commonplace;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class LibbyJourney {
    static final int MAX_BYTES=2*1024*1024;
    final String title,author;
    final Double progress;
    final int highlights,notes;
    final boolean hasCirculationDates;

    private LibbyJourney(String title,String author,Double progress,int highlights,int notes,boolean hasCirculationDates) {
        this.title=title; this.author=author; this.progress=progress;
        this.highlights=highlights; this.notes=notes; this.hasCirculationDates=hasCirculationDates;
    }

    /**
     * Local preview only. Borrow/return events are NOT reading start/finish events,
     * and partial progress never creates a completed read.
     */
    static LibbyJourney parse(String contents) throws JSONException {
        if(contents==null||contents.getBytes(java.nio.charset.StandardCharsets.UTF_8).length>MAX_BYTES)
            throw new JSONException("Reading export exceeds 2 MB.");
        String text=contents.trim();
        if(text.startsWith("\uFEFF"))text=text.substring(1);
        JSONObject root=new JSONObject(text);
        JSONObject journey=root.optJSONObject("readingJourney");
        if(journey==null)throw new JSONException("This is not a Libby Reading Journey export.");
        Object titleValue=journey.opt("title");
        String title=(titleValue instanceof JSONObject
            ? ((JSONObject)titleValue).optString("text","") : journey.optString("title","")).trim();
        if(title.isEmpty()||title.length()>500)
            throw new JSONException("The export has no valid book title.");
        String author=journey.optString("author","").trim();
        if(author.length()>500)author=author.substring(0,500);
        double raw=journey.optDouble("percent",Double.NaN);
        Double progress=Double.isNaN(raw)||Double.isInfinite(raw)||raw<0||raw>100
            ? null : (raw<=1?raw*100:raw);
        JSONArray array=root.optJSONArray("highlights");
        int highlights=0,notes=0;
        if(array!=null)for(int i=0;i<array.length();i++){
            JSONObject entry=array.optJSONObject(i);
            if(entry==null)continue;
            if(!entry.optString("quote","").trim().isEmpty())highlights++;
            if(!entry.optString("note","").trim().isEmpty())notes++;
        }
        JSONArray circulation=root.optJSONArray("circulation");
        boolean hasDates=false;
        if(circulation!=null)for(int i=0;i<circulation.length();i++){
            JSONObject e=circulation.optJSONObject(i);
            if(e!=null && e.optLong("timestamp",0)>0 &&
               ("borrowed".equals(e.optString("activity"))||"returned".equals(e.optString("activity"))))
                hasDates=true;
        }
        return new LibbyJourney(title,author,progress,highlights,notes,hasDates);
    }
}
