package com.qorbaa.members.preview;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class QurbaImportDocumentMetadataTest {
    @Test public void matchesSupportedNamesAndLengthBounds() {
        for (String name : new String[] {"database.ged", "شجرة.GED", "ancestry.txt", "family.XLSX ", "table.csv"}) {
            assertTrue(name, QurbaImportDocument.admissible(name, QurbaImportStream.UNKNOWN_SIZE));
            assertTrue(name, QurbaImportDocument.admissible(name, QurbaImportStream.MAX_BYTES));
            assertFalse(name, QurbaImportDocument.admissible(name, QurbaImportStream.MAX_BYTES + 1L));
        }
    }

    @Test public void rejectsUnsafeOrUnsupportedNamesAndInvalidDeclaredSizes() {
        for (String name : new String[] {null, "", ".ged", "subdir/a.ged", "subdir\\a.ged", "x\n.ged",
            "family.gedcom", "family.xlsx.exe", "a".repeat(256) + ".txt"}) {
            assertFalse(name, QurbaImportDocument.admissible(name, 10));
        }
        for (long size : new long[] {-2, 0, Long.MAX_VALUE}) {
            assertFalse(QurbaImportDocument.admissible("family.ged", size));
        }
    }
}
