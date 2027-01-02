package com.adelechase.commonplace;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.Locale;

/** Local note editor validation, independent of the SDK and the UI. */
final class NoteWritePolicy {
    static final int MAX_BYTES = 256 * 1024;

    static String newTitle(String input) {
        String title = Normalizer.normalize(input.trim(), Normalizer.Form.NFC);
        if (title.toLowerCase(Locale.ROOT).endsWith(".md")) title = title.substring(0,title.length()-3).trim();
        if (title.isEmpty() || title.startsWith(".") || title.endsWith(".") ||
                title.getBytes(StandardCharsets.UTF_8).length > 160 ||
                title.matches("(?s).*[/\\\\:*?\"<>|#%\\p{Cntrl}].*") ||
                title.codePoints().anyMatch(c -> Character.getType(c)==Character.FORMAT))
            throw new IllegalArgumentException("Use a title without slashes, control characters, or reserved filename symbols.");
        return title;
    }

    static boolean sameName(String a, String b) {
        return Normalizer.normalize(a, Normalizer.Form.NFC).equalsIgnoreCase(Normalizer.normalize(b, Normalizer.Form.NFC));
    }

    static boolean editable(RemoteVaultCatalog.Entry e) {
        return e.note() && !e.archive && !e.hidden &&
                !e.name.toLowerCase(Locale.ROOT).startsWith("template -") &&
                !RemoteVaultCatalog.pathHas(e,"imports","attachments","archive","system") &&
                e.size >= 0 && e.size <= MAX_BYTES;
    }

    static boolean allowedFolderSegment(String value) {
        return !value.isBlank() && !RemoteVaultCatalog.hiddenName(value) &&
                !RemoteVaultCatalog.archiveName(value) &&
                !java.util.Arrays.asList("imports","attachments","archive","system").contains(RemoteVaultCatalog.segment(value));
    }

    /** Fail closed on malformed UTF-8; never save a replacement-character conversion. */
    static String decode(byte[] bytes) throws CharacterCodingException {
        return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
    }

    static byte[] checkedBytes(String markdown) {
        if (markdown.indexOf(0)>=0) throw new IllegalArgumentException("Notes must contain text, not binary data.");
        byte[] bytes=markdown.getBytes(StandardCharsets.UTF_8);
        if (bytes.length>MAX_BYTES) throw new IllegalArgumentException("This editor supports notes up to 256 KB.");
        return bytes;
    }

    static String newMarkdown(String title,String body) {
        // The user's first line is not duplicated. Filename is the title; body remains Markdown.
        return body;
    }

    static boolean revisionMatches(RemoteVaultCatalog.Entry original,long id,long parent,String name,long size,long modified,String fingerprint) {
        return original.id==id && original.parent==parent && original.name.equals(name) &&
                original.size==size && original.modified==modified &&
                !original.fingerprint.isEmpty() && original.fingerprint.equals(fingerprint);
    }

    private NoteWritePolicy(){}
}
