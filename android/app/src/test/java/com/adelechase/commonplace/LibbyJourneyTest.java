package com.adelechase.commonplace;
import org.junit.Test;
import org.json.JSONException;
import static org.junit.Assert.*;
public class LibbyJourneyTest {
    @Test public void readsObjectTitleAndFraction() throws Exception {
        LibbyJourney r=LibbyJourney.parse("{\"readingJourney\":{\"title\":{\"text\":\"Example\",\"titleId\":\"1\"},\"author\":\"Example Writer\",\"percent\":0.42},\"highlights\":[{\"quote\":\"passage\",\"note\":\"note\"},{\"note\":\"other\"}],\"circulation\":[{\"activity\":\"borrowed\",\"timestamp\":1}]}");
        assertEquals("Example",r.title);
        assertEquals(42,r.progress,0.00001);
        assertEquals(1,r.highlights);
        assertEquals(2,r.notes);
        assertTrue(r.hasCirculationDates);
    }
    @Test public void acceptsPercentAndMissingAuthor() throws Exception {
        LibbyJourney r=LibbyJourney.parse("{\"readingJourney\":{\"title\":\"Example\",\"percent\":75}}");
        assertEquals(75,r.progress,0.00001);
        assertEquals("",r.author);
        assertFalse(r.hasCirculationDates);
    }
    @Test(expected=JSONException.class) public void rejectsUnrelatedFiles() throws Exception {
        LibbyJourney.parse("{\"books\":[]}");
    }
    @Test public void neverAssumesInvalidProgressOrCompletion() throws Exception {
        LibbyJourney r=LibbyJourney.parse("{\"readingJourney\":{\"title\":\"Example\",\"percent\":-3},\"circulation\":[{\"activity\":\"returned\",\"timestamp\":1}]}");
        assertNull(r.progress);
        assertTrue(r.hasCirculationDates);
    }
}
