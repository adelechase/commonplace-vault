package com.adelechase.commonplace;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.NumberFormat;

public final class ReadingImportActivity extends Activity {
    private static final int PICK_JOURNEY=101;
    private TextView result;
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        LinearLayout layout=NativeUi.page(this,"Reading imports");
        NativeUi.text(this,layout,"Open a Libby Reading Journey data export to see what can be imported. The file stays on your phone; this preview does not change Commonplace, Goodreads or StoryGraph.");
        NativeUi.action(this,layout,"Choose a Libby export  →", v->choose());
        result=NativeUi.text(this,layout,"No export selected.");
        result.setTextIsSelectable(true);
        NativeUi.action(this,layout,"Back",v->finish());
    }
    private void choose(){
        Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"application/json","text/plain","application/octet-stream"});
        startActivityForResult(i,PICK_JOURNEY);
    }
    @Override protected void onActivityResult(int request,int status,Intent data){
        super.onActivityResult(request,status,data);
        if(request!=PICK_JOURNEY||status!=RESULT_OK||data==null||data.getData()==null)return;
        Uri uri=data.getData();
        result.setText("Checking the export…");
        new Thread(()->{
            try(InputStream stream=getContentResolver().openInputStream(uri)){
                if(stream==null)throw new IllegalArgumentException("Cannot open the chosen file.");
                ByteArrayOutputStream output=new ByteArrayOutputStream();
                byte[] buffer=new byte[8192]; int n;
                while((n=stream.read(buffer))!=-1){
                    if(output.size()+n>LibbyJourney.MAX_BYTES)throw new IllegalArgumentException("Reading export exceeds 2 MB.");
                    output.write(buffer,0,n);
                }
                LibbyJourney book=LibbyJourney.parse(output.toString(StandardCharsets.UTF_8.name()));
                String summary=book.title+(book.author.isEmpty()?"":"\n"+book.author)
                    +"\n\nProgress: "+(book.progress==null?"not included":NumberFormat.getNumberInstance().format(book.progress)+"%")
                    +"\nHighlights: "+book.highlights+"\nNotes: "+book.notes
                    +"\nLoan dates: "+(book.hasCirculationDates?"included (not reading dates)":"not included")
                    +"\n\nPreview only. Nothing has been uploaded or saved.";
                runOnUiThread(()->{if(!isFinishing())result.setText(summary);});
            }catch(Exception error){
                runOnUiThread(()->{if(!isFinishing())result.setText("Could not read this Libby Reading Journey export. Choose a JSON data export (up to 2 MB).");});
            }
        },"libby-preview").start();
    }
}
