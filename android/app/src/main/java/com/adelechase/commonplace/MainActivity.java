package com.adelechase.commonplace;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.os.Bundle;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;

/** Native Android views. This milestone is an isolated local workspace, not a web session. */
public final class MainActivity extends Activity {
    private static final int BLACK=Color.BLACK, WHITE=0xfff1f1ec, MUTED=0xffb4b4ad, GOLD=0xfff1ce57, LINE=0xff343434;
    private static final String[] TABS={"Studio","Today","Journal","Library","Media","Search"};
    private static final String[] STATUSES={"Want to read","Currently reading","Read","DNF"};
    private VaultData data;private LocalVault store;private String current="Studio",folder=null;private LinearLayout root,body;
    private EditText noteTitle,noteBody,bookTitle,bookAuthor;
    private VaultData.Entry editingNote;private VaultData.Book editingBook;
    private String search="",bookMonth=YearMonth.now().toString();
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    @Override public void onCreate(Bundle b){super.onCreate(b);
        getWindow().setStatusBarColor(BLACK);getWindow().setNavigationBarColor(BLACK);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        store=new LocalVault(this);
        try{data=store.read();}catch(Exception e){new AlertDialog.Builder(this).setTitle("Could not read saved notes").setMessage("No data was overwritten. Close the app and preserve its storage.").setPositiveButton("Close",(d,w)->finish()).setCancelable(false).show();return;}
        current=getPreferences(MODE_PRIVATE).getString("view","Studio");render();
    }
    private boolean save(){try{store.write(data);return true;}catch(Exception e){new AlertDialog.Builder(this).setTitle("Save failed").setMessage("Your previous saved copy is intact. Please try again before closing this screen.").setPositiveButton("OK",null).show();return false;}}
    private TextView text(LinearLayout p,String value,float size,int color,boolean bold){
        TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(color);if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        t.setPadding(0,dp(6),0,dp(6));p.addView(t,new LinearLayout.LayoutParams(-1,-2));return t;
    }
    private LinearLayout col(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
    private LinearLayout row(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.HORIZONTAL);l.setGravity(Gravity.CENTER_VERTICAL);return l;}
    private void divider(LinearLayout p){View v=new View(this);v.setBackgroundColor(LINE);p.addView(v,new LinearLayout.LayoutParams(-1,dp(1)));}
    private Button button(String label,Runnable action){Button b=new Button(this,null,android.R.attr.borderlessButtonStyle);b.setAllCaps(false);b.setText(label);b.setTextColor(GOLD);b.setTextSize(15);b.setMinHeight(dp(48));b.setMinimumHeight(dp(48));b.setPadding(dp(10),dp(8),dp(10),dp(8));b.setOnClickListener(v->action.run());return b;}
    private ImageButton navButton(String tab){
        ImageButton b=new ImageButton(this,null,android.R.attr.borderlessButtonStyle);
        int icon;
        switch(tab){
            case "Today":icon=R.drawable.nav_today;break;
            case "Journal":icon=R.drawable.nav_journal;break;
            case "Library":icon=R.drawable.nav_library;break;
            case "Media":icon=R.drawable.nav_media;break;
            case "Search":icon=R.drawable.nav_search;break;
            default:icon=R.drawable.nav_studio;break;
        }
        String label=tab.equals("Media")?"Media Archive":tab;
        b.setImageResource(icon);b.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        b.setPadding(dp(8),dp(8),dp(8),dp(8));
        b.setContentDescription(label);b.setTooltipText(label);
        b.setSelected(tab.equals(current));b.setColorFilter(tab.equals(current)?GOLD:MUTED,PorterDuff.Mode.SRC_IN);
        b.setOnClickListener(v->navigate(tab));return b;
    }
    private void link(LinearLayout p,String label,Runnable action){Button b=button(label,action);b.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);p.addView(b,new LinearLayout.LayoutParams(-1,-2));}
    private EditText input(LinearLayout p,String hint,String value,boolean multiline){
        EditText e=new EditText(this);e.setTextColor(WHITE);e.setHintTextColor(MUTED);e.setTextSize(16);e.setHint(hint);e.setText(value);e.setSelectAllOnFocus(false);
        e.setPadding(dp(4),dp(9),dp(4),dp(9));e.setSingleLine(!multiline);if(multiline){e.setGravity(Gravity.TOP|Gravity.START);e.setMinLines(6);e.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE|android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);}
        p.addView(e,new LinearLayout.LayoutParams(-1,-2));return e;
    }
    private void layout(String title,boolean navigation){
        root=col();root.setBackgroundColor(BLACK);
        if(android.os.Build.VERSION.SDK_INT>=30){getWindow().setDecorFitsSystemWindows(false);root.setOnApplyWindowInsetsListener((v,insets)->{
            android.graphics.Insets b=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());v.setPadding(b.left,b.top,b.right,b.bottom);return insets;});}
        LinearLayout header=row();header.setPadding(dp(12),dp(4),dp(8),dp(2));root.addView(header);
        TextView label=new TextView(this);label.setText(title);label.setTextColor(WHITE);label.setTextSize(25);label.setTypeface(Typeface.DEFAULT,Typeface.BOLD);header.addView(label,new LinearLayout.LayoutParams(0,-2,1));
        if(navigation){Button index=button("Index",()->navigate("Index"));header.addView(index);Button add=button("+",()->newNote("Note",folder==null?VaultData.ROOT_FOLDER:folder));add.setContentDescription("New note");header.addView(add);}
        else header.addView(button("Back",this::backFromEditor));
        divider(root);ScrollView sc=new ScrollView(this);sc.setFillViewport(true);root.addView(sc,new LinearLayout.LayoutParams(-1,0,1));body=col();body.setPadding(dp(18),dp(12),dp(18),dp(22));sc.addView(body);
        if(navigation){divider(root);LinearLayout nav=row();for(String tab:TABS){ImageButton b=navButton(tab);nav.addView(b,new LinearLayout.LayoutParams(0,dp(56),1));}root.addView(nav);}
        setContentView(root);root.requestApplyInsets();
    }
    private void navigate(String view){current=view;folder=null;search="";editingNote=null;editingBook=null;getPreferences(MODE_PRIVATE).edit().putString("view",view).apply();render();}
    private void render(){layout(current.equals("Media")?"Media Archive":current,true);
        switch(current){
            case "Today":today();break;case "Journal":journal();break;case "Library":library();break;case "Index":index();break;
            case "Media":media();break;case "Search":searchView();break;default:studio();break;
        }}
    private void studio(){
        text(body,"Your commonplace book",24,WHITE,true);
        text(body,"Local preview • No live MEGA data connected",14,MUTED,false);
        if(BuildConfig.MEGA_ENABLED)link(body,"MEGA vault (read-only)",()->startActivity(new Intent().setClassName(this,"com.adelechase.commonplace.MegaConnectionActivity")));
        link(body,"+  Quick capture",this::captureKind); divider(body);
        text(body,"Recent notes",18,WHITE,true);
        List<VaultData.Entry> list=data.findNotes("",null,null);
        if(list.isEmpty())text(body,"No notes yet. Add an idea, memory or task.",15,MUTED,false);
        for(int i=0;i<Math.min(list.size(),8);i++)noteRow(body,list.get(i));
        link(body,"Browse Index",()->navigate("Index"));
        link(body,"Reading journal",()->navigate("Media"));
        text(body,"Private to this device. Sync and downloadable AI models are being developed next.",13,MUTED,false);
    }
    private void captureKind(){String[] kinds={"Note","Task","Memory","Idea"};new AlertDialog.Builder(this).setTitle("Quick capture").setItems(kinds,(d,i)->newNote(kinds[i],VaultData.ROOT_FOLDER)).show();}
    private void today(){
        text(body,LocalDate.now().format(DateTimeFormatter.ofPattern("EEEE, MMMM d")),23,WHITE,true);
        LinearLayout actions=row();actions.addView(button("+ Task",()->newNote("Task",VaultData.ROOT_FOLDER)));actions.addView(button("+ Memory",()->newNote("Memory",VaultData.ROOT_FOLDER)));actions.addView(button("+ Note",()->newNote("Note",VaultData.ROOT_FOLDER)));body.addView(actions);divider(body);
        boolean show=false;for(VaultData.Entry n:data.findNotes("",null,null))if(n.date.equals(LocalDate.now().toString())||("Task".equals(n.kind)&&!n.done)){noteRow(body,n);show=true;}
        if(!show)text(body,"Nothing to do yet. Add a task.",15,MUTED,false);
    }
    private void journal(){link(body,"+ New entry",()->newNote("Memory",VaultData.ROOT_FOLDER));divider(body);
        List<VaultData.Entry> list=data.findNotes("",null,"Memory");if(list.isEmpty())text(body,"Your journal entries will appear here.",15,MUTED,false);for(VaultData.Entry n:list)noteRow(body,n);}
    private void library(){text(body,"Notes and attachments",18,WHITE,true);if(folder!=null){text(body,VaultData.folderLabel(folder),16,GOLD,false);link(body,"All folders",()->{folder=null;render();});}
        List<VaultData.Entry> list=data.findNotes("",folder,null);if(list.isEmpty())text(body,"No notes in this view.",15,MUTED,false);
        for(VaultData.Entry n:list)noteRow(body,n);}
    private void index(){text(body,"Folders",18,WHITE,true);link(body,"+ New folder",()->{EditText e=new EditText(this);e.setHint("Folder name or path");new AlertDialog.Builder(this).setTitle("New folder").setView(e).setPositiveButton("Add",(d,w)->{String v=e.getText().toString().trim();if(data.addFolder(v)){save();render();}else Toast.makeText(this,"Enter a valid relative folder path.",Toast.LENGTH_LONG).show();}).setNegativeButton("Cancel",null).show();});
        for(String f:data.folderChoices()){long count=data.notes.stream().filter(n->f.equals(n.folder)).count();if(f.isEmpty()&&count==0)continue;link(body,VaultData.folderLabel(f)+"    "+count,()->{current="Library";folder=f;render();});divider(body);}}
    private void noteRow(LinearLayout p,VaultData.Entry n){
        LinearLayout r=row();if("Task".equals(n.kind)){CheckBox box=new CheckBox(this);box.setContentDescription("Complete "+n.label());box.setChecked(n.done);box.setOnCheckedChangeListener((b,c)->{n.done=c;n.updated=System.currentTimeMillis();save();});r.addView(box);}
        LinearLayout info=col();String prefix="Memory".equals(n.kind)?"○ ":"Idea".equals(n.kind)?"! ":"";
        text(info,prefix+n.label(),17,WHITE,true);text(info,VaultData.folderLabel(n.folder)+"  •  "+n.date+(n.attachments.isEmpty()?"":"  •  "+n.attachments.size()+" attached"),12,MUTED,false);
        r.addView(info,new LinearLayout.LayoutParams(0,-2,1));r.setMinimumHeight(dp(62));info.setOnClickListener(v->editNote(n));info.setFocusable(true);info.setContentDescription("Open "+n.label()+", "+VaultData.folderLabel(n.folder));p.addView(r);divider(p);
    }
    private void searchView(){EditText q=input(body,"Search note titles and text",search,false);LinearLayout results=col();body.addView(results);
        Runnable refresh=()->{results.removeAllViews();for(VaultData.Entry n:data.findNotes(q.getText().toString(),null,null))noteRow(results,n);};q.addTextChangedListener(new TextWatcher(){public void beforeTextChanged(CharSequence s,int st,int c,int a){}public void onTextChanged(CharSequence s,int st,int before,int count){search=s.toString();refresh.run();}public void afterTextChanged(Editable e){}});refresh.run();}
    private void newNote(String kind,String f){VaultData.Entry n=new VaultData.Entry();n.kind=kind;n.folder=f;
        editNote(n);}
    private void editNote(VaultData.Entry n){editingNote=n;editingBook=null;layout("Note",false);
        noteTitle=input(body,"Title",n.title,false);noteTitle.setTextSize(24);
        Spinner sp=new Spinner(this);ArrayList<String> fs=new ArrayList<>(data.folderChoices());if(!fs.contains(n.folder))fs.add(n.folder);
        List<String> labels=new ArrayList<>();for(String f:fs)labels.add(VaultData.folderLabel(f));
        ArrayAdapter<String> a=new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,labels);sp.setAdapter(a);sp.setSelection(fs.indexOf(n.folder));body.addView(sp);
        noteBody=input(body,"Write here…",n.body,true);
        if(!data.notes.contains(n))link(body,"+ Use a template",()->chooseTemplate());
        for(String uri:n.attachments){link(body,"Open attachment",()->openAttachment(uri));}
        link(body,"+ Save and attach a file",()->{captureNote(sp,fs);if(!save())return;Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);startActivityForResult(i,21);});
        link(body,"Save note",()->{captureNote(sp,fs);if(save()){editingNote=null;render();}});
    }
    private void chooseTemplate(){
        if(!noteBody.getText().toString().trim().isEmpty()){
            Toast.makeText(this,"Templates are available for blank notes.",Toast.LENGTH_SHORT).show();return;
        }
        String[] labels={"Pottery","Writing","Other project"};
        String[] templates={"Clay type:\nGlaze:\n\nNotes:\n","Working idea:\n\nDraft:\n","Goal:\n\nNext steps:\n"};
        new AlertDialog.Builder(this).setTitle("Choose a note template").setItems(labels,(d,i)->noteBody.setText(templates[i])).setNegativeButton("Cancel",null).show();
    }
    private void captureNote(Spinner sp,List<String> fs){VaultData.Entry n=editingNote;n.title=noteTitle.getText().toString();n.body=noteBody.getText().toString();n.folder=fs.get(sp.getSelectedItemPosition());data.rememberFolder(n.folder);n.updated=System.currentTimeMillis();if(!data.notes.contains(n))data.notes.add(n);}
    @Override protected void onActivityResult(int req,int code,Intent i){super.onActivityResult(req,code,i);if(req==21&&code==RESULT_OK&&i!=null&&i.getData()!=null&&editingNote!=null){Uri uri=i.getData();try{getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);if(!editingNote.attachments.contains(uri.toString()))editingNote.attachments.add(uri.toString());if(save())editNote(editingNote);}catch(Exception e){Toast.makeText(this,"This provider did not grant lasting access.",Toast.LENGTH_LONG).show();}}}
    private void openAttachment(String uri){try{Uri u=Uri.parse(uri);Intent i=new Intent(Intent.ACTION_VIEW).setDataAndType(u,getContentResolver().getType(u)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);startActivity(i);}catch(Exception e){Toast.makeText(this,"Attachment unavailable.",Toast.LENGTH_LONG).show();}}
    private void media(){text(body,"Reading journal",22,WHITE,true);LinearLayout controls=row();controls.addView(button("+ Book",()->editBook(new VaultData.Book())));controls.addView(button("Libby import",()->startActivity(new Intent(this,ReadingImportActivity.class))));body.addView(controls);
        EditText q=input(body,"Search all months","",false);TreeSet<String> months=new TreeSet<>(Collections.reverseOrder());months.add(YearMonth.now().toString());for(VaultData.Book b:data.books)months.add(Instant.ofEpochMilli(b.updated).atZone(ZoneId.systemDefault()).toLocalDate().toString().substring(0,7));
        ArrayList<String> ms=new ArrayList<>(months);ms.add("All months");Spinner select=new Spinner(this);select.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,ms));select.setSelection(Math.max(0,ms.indexOf(bookMonth)));body.addView(select);LinearLayout list=col();body.addView(list);
        Runnable draw=()->{list.removeAllViews();String term=q.getText().toString();String selected=String.valueOf(select.getSelectedItem());String month=term.trim().isEmpty()&&!selected.equals("All months")?selected:null;for(VaultData.Book b:data.findBooks(term,month,ZoneId.systemDefault())){text(list,b.status,17,GOLD,true);link(list,b.title+"\n"+b.author+"   •   "+b.progress+"%",()->editBook(b));divider(list);}if(list.getChildCount()==0)text(list,"No books in this view.",15,MUTED,false);};
        select.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener(){public void onItemSelected(android.widget.AdapterView<?> p,View v,int i,long id){bookMonth=ms.get(i);draw.run();}public void onNothingSelected(android.widget.AdapterView<?> a){}});q.addTextChangedListener(new TextWatcher(){public void beforeTextChanged(CharSequence s,int st,int c,int a){}public void onTextChanged(CharSequence s,int st,int before,int count){draw.run();}public void afterTextChanged(Editable e){}});draw.run();
    }
    private void editBook(VaultData.Book b){editingBook=b;editingNote=null;layout("Reading update",false);
        bookTitle=input(body,"Book title",b.title,false);bookAuthor=input(body,"Author",b.author,false);
        Spinner status=new Spinner(this);status.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,STATUSES));status.setSelection(Math.max(0,Arrays.asList(STATUSES).indexOf(b.status)));body.addView(status);
        EditText start=input(body,"Start date (YYYY-MM-DD)",b.start,false),finish=input(body,"Finish date (YYYY-MM-DD)",b.finish,false);
        LinearLayout formats=row();CheckBox print=new CheckBox(this);print.setText("Print");print.setChecked(b.print);formats.addView(print);CheckBox audio=new CheckBox(this);audio.setText("Audio");audio.setChecked(b.audio);formats.addView(audio);EditText percent=new EditText(this);percent.setHint("%");percent.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);percent.setText(String.valueOf(b.progress));formats.addView(percent,new LinearLayout.LayoutParams(0,-2,1));body.addView(formats);
        text(body,"Rating",16,WHITE,true);final int[] quarters={b.ratingQuarters};
        RatingBar stars=new RatingBar(this);stars.setNumStars(5);stars.setStepSize(.25f);stars.setRating(b.ratingQuarters/4f);stars.setContentDescription("Rate from zero to five stars in quarter-star increments");
        LinearLayout.LayoutParams starParams=new LinearLayout.LayoutParams(-2,-2);body.addView(stars,starParams);
        TextView ratingValue=text(body,b.ratingQuarters==0?"Not rated":String.valueOf(b.ratingQuarters/4.0)+" / 5",14,MUTED,false);
        stars.setOnRatingBarChangeListener((bar,value,fromUser)->{quarters[0]=Math.round(value*4);ratingValue.setText(quarters[0]==0?"Not rated":String.valueOf(quarters[0]/4.0)+" / 5");});
        MultiAutoCompleteTextView tags=new MultiAutoCompleteTextView(this);tags.setTextColor(WHITE);tags.setHintTextColor(MUTED);tags.setHint("Tags (comma separated)");tags.setText(b.tags);tags.setThreshold(1);tags.setTokenizer(new MultiAutoCompleteTextView.CommaTokenizer());
        TreeSet<String> prior=new TreeSet<>(String.CASE_INSENSITIVE_ORDER);for(VaultData.Book prev:data.books)for(String tag:prev.tags.split(","))if(!tag.trim().isEmpty())prior.add(tag.trim());
        tags.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_dropdown_item_1line,new ArrayList<>(prior)));body.addView(tags);
        EditText review=input(body,"Private review notes",b.review,true);CheckBox ready=new CheckBox(this);ready.setText("Review finished");ready.setChecked(b.reviewFinished);body.addView(ready);
        text(body,"Saved locally only. No Goodreads or StoryGraph changes are sent from this preview.",13,MUTED,false);
        link(body,"Save reading update",()->{String title=bookTitle.getText().toString().trim(),author=bookAuthor.getText().toString().trim();if(title.isEmpty()){bookTitle.setError("Enter a title");return;}String sd=start.getText().toString().trim(),fd=finish.getText().toString().trim();try{if(!sd.isEmpty())LocalDate.parse(sd);if(!fd.isEmpty())LocalDate.parse(fd);}catch(Exception e){start.setError("Use YYYY-MM-DD");return;}int p;try{p=Integer.parseInt(percent.getText().toString());if(p<0||p>100)throw new Exception();}catch(Exception e){percent.setError("Enter 0–100");return;}
            VaultData.Book duplicate=data.duplicate(title,author,b.id);if(duplicate!=null){new AlertDialog.Builder(this).setTitle("Book already in your journal").setMessage("Status: "+duplicate.status).setPositiveButton("Open existing",(d,w)->editBook(duplicate)).setNegativeButton("Cancel",null).show();return;}
            b.title=title;b.author=author;b.status=String.valueOf(status.getSelectedItem());b.start=sd;b.finish=fd;b.print=print.isChecked();b.audio=audio.isChecked();b.progress=p;b.ratingQuarters=quarters[0];b.tags=tags.getText().toString();b.review=review.getText().toString();b.reviewFinished=ready.isChecked();b.updated=System.currentTimeMillis();if(!data.books.contains(b))data.books.add(b);if(save()){editingBook=null;render();}});
    }
    private void backFromEditor(){if(editingNote!=null||editingBook!=null){new AlertDialog.Builder(this).setTitle("Leave editor?").setMessage("Unsaved changes will be discarded.").setPositiveButton("Discard",(d,w)->{editingNote=null;editingBook=null;render();}).setNegativeButton("Keep editing",null).show();}else navigate("Studio");}
    @Override public void onBackPressed(){if(editingNote!=null||editingBook!=null)backFromEditor();else if(!"Studio".equals(current))navigate("Studio");else super.onBackPressed();}
}
