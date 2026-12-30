package me.meeshy.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

/** Ce qui reste sur le disque quand deux partages se suivent (#26814). */
public class ShareBatchesTest {

    private static Set<String> names(String... names) {
        return new HashSet<>(Arrays.asList(names));
    }

    private static ShareBatches<String> opened(String... names) {
        ShareBatches<String> batches = new ShareBatches<>();
        for (String name : names) {
            batches.open(name, name + " annonce", name + " copie");
        }
        return batches;
    }

    @Test
    public void aShareIsAnnouncedThenTakenOnce() {
        ShareBatches<String> batches = opened("un");
        assertEquals("un annonce", batches.announce());
        assertEquals("un copie", batches.consume("un"));
        assertNull(batches.consume("un"));
        assertNull(batches.announce());
    }

    @Test
    public void aSecondShareKeepsTheFilesTheFirstOneIsStillReading() {
        ShareBatches<String> batches = opened("un");
        batches.announce();
        batches.open("deux", "deux annonce", "deux copie");
        assertEquals(names("un", "deux"), batches.alive());
        assertEquals("un copie", batches.consume("un"));
        assertEquals(names("un", "deux"), batches.alive());
    }

    @Test
    public void releasingTheFirstShareLeavesTheSecondWhateverItsState() {
        ShareBatches<String> batches = opened("un");
        batches.announce();
        batches.consume("un");
        batches.open("deux", "deux annonce", "deux copie");
        batches.announce();
        batches.consume("deux");
        batches.release("un");
        assertEquals(names("deux"), batches.alive());
        batches.release("deux");
        assertEquals(Collections.emptySet(), batches.alive());
    }

    @Test
    public void aShareReplacedBeforeTheWebKnewItIsForgotten() {
        ShareBatches<String> batches = opened("un", "deux");
        assertEquals(names("deux"), batches.alive());
        assertEquals("deux annonce", batches.announce());
        assertNull(batches.consume("un"));
    }

    @Test
    public void announcingAShareForgetsThoseAReloadedPageNeverReleased() {
        ShareBatches<String> batches = opened("un");
        batches.announce();
        batches.open("deux", "deux annonce", "deux copie");
        batches.announce();
        assertEquals(names("deux"), batches.alive());
    }

    @Test
    public void aWebThatNamesNoBatchTakesTheWaitingShareAndReleasesOnlyWhatItTook() {
        ShareBatches<String> batches = opened("un");
        assertEquals("un copie", batches.consume(null));
        assertNull(batches.consume(null));
        batches.open("deux", "deux annonce", "deux copie");
        batches.release(null);
        assertEquals(names("deux"), batches.alive());
        assertEquals("deux copie", batches.consume(null));
    }
}
