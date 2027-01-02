package com.adelechase.commonplace;

import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.*;
import java.util.regex.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** An inverted index of keyed, normalized words, not copies of note bodies. */
final class SearchIndexTokens {
    static final int MAX_TERMS=50000, MAX_QUERY_TERMS=12;
    private static final Pattern WORD=Pattern.compile("[\\p{L}\\p{N}\\p{M}]+");
    private static final char[] HEX="0123456789abcdef".toCharArray();
    static List<String> words(String text,int max){
        String normalized=Normalizer.normalize(text,Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        Matcher matcher=WORD.matcher(normalized);
        LinkedHashSet<String> terms=new LinkedHashSet<>();
        while(matcher.find()){
            String term=matcher.group();
            if(term.length()>512)continue;
            terms.add(term);
            if(terms.size()>max)throw new IllegalArgumentException("Too many distinct terms");
        }
        return new ArrayList<>(terms);
    }
    static String encode(List<String> words,byte[] key){
        try{
            Mac mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key,"HmacSHA256"));
            StringBuilder result=new StringBuilder(words.size()*34);
            for(String word:words){
                byte[] digest=mac.doFinal(word.getBytes(StandardCharsets.UTF_8));
                if(result.length()>0)result.append(' ');
                result.append('t');
                for(int i=0;i<16;i++){result.append(HEX[(digest[i]&255)>>>4]); result.append(HEX[digest[i]&15]);}
                Arrays.fill(digest,(byte)0);
            }
            return result.toString();
        }catch(java.security.GeneralSecurityException e){throw new IllegalStateException(e);}
    }
    static String index(String note,byte[] key){
        return index(note,key,false);
    }
    // Only passed for explicitly selected, path-scoped Bee archive records or
    // Bee journals the owner chose for the regular library. Other restricted
    // or malformed notes remain excluded.
    static String index(String note,byte[] key,boolean allowRestrictedBeeRecord){
        RemoteVaultCatalog.Properties p=RemoteVaultCatalog.properties(note);
        if(!p.valid||(p.restricted&&!(allowRestrictedBeeRecord&&"restricted".equalsIgnoreCase(p.privacy))))return null;
        return encode(words(note,MAX_TERMS),key);
    }
    static String query(String input,byte[] key){return encode(words(input,MAX_QUERY_TERMS),key);}
}
