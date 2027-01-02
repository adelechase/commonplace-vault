package com.adelechase.commonplace;

import org.junit.Test;
import static org.junit.Assert.*;
import java.util.*;

public class SearchIndexTokensTest {
    private final byte[] key=new byte[32];

    @Test public void wordsAreCaseInsensitiveAndUnicodeNormalized(){
        assertEquals(Arrays.asList("café","pottery","wheel"),SearchIndexTokens.words("CAFÉ Pottery cafe\u0301 wheel!",12));
        assertEquals(SearchIndexTokens.query("STUDIO",key),SearchIndexTokens.query("studio",key));
    }
    @Test public void hashedTermsAreFtsSafeAndNotReadable(){
        String terms=SearchIndexTokens.index("---\nprivacy: personal\n---\nI threw a ceramic bowl",key);
        assertNotNull(terms);
        assertFalse(terms.contains("ceramic"));
        assertTrue(terms.matches("t[0-9a-f]{32}( t[0-9a-f]{32})*"));
        assertTrue(Arrays.asList(terms.split(" ")).contains(SearchIndexTokens.query("CERAMIC",key)));
        byte[] other=new byte[32];other[0]=1;
        assertNotEquals(SearchIndexTokens.query("ceramic",key),SearchIndexTokens.query("ceramic",other));
    }
    @Test public void restrictedOrMalformedNotesNeverProduceTerms(){
        assertNull(SearchIndexTokens.index("---\nprivacy: restricted\n---\nceramic",key));
        assertNull(SearchIndexTokens.index("---\nprivacy: restricted\nceramic",key));
        assertNull(SearchIndexTokens.index("---\nprivacy: personal\nprivacy: restricted\n---\nceramic",key));
    }
    @Test public void explicitBeeRecordScopeAllowsPrivateLocalSearchButRejectsMalformedRecords(){
        String raw="---\nsource: bee\nprivacy: restricted\n---\nsynthetic conversation";
        assertNull(SearchIndexTokens.index(raw,key));
        String terms=SearchIndexTokens.index(raw,key,true);
        assertNotNull(terms);
        assertTrue(Arrays.asList(terms.split(" ")).contains(SearchIndexTokens.query("conversation",key)));
        assertFalse(terms.contains("conversation"));
        assertNull(SearchIndexTokens.index("---\nprivacy: restricted\nsynthetic conversation",key,true));
        assertNull(SearchIndexTokens.index("---\nprivacy: restricted\nprivacy: personal\n---\nsynthetic conversation",key,true));
    }
    @Test public void querySyntaxIsDataNotSqlOrFtsOperators(){
        String q=SearchIndexTokens.query("ceramic OR \"wheel\" * -",key);
        assertTrue(q.matches("t[0-9a-f]{32}( t[0-9a-f]{32})*"));
        assertEquals(3,q.split(" ").length);
    }
    @Test(expected=IllegalArgumentException.class)
    public void quotaIsEnforced(){
        SearchIndexTokens.words("a b c",2);
    }
}
