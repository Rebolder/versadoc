package versadoc.adapters;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import versadoc.web.ApiException;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Извлечение текста из DOCX, PDF (с текстовым слоем), Markdown и TXT. Тип определяется по содержимому, а не по имени файла.
 * Заголовки DOCX (стили Heading/Заголовок) переводятся в «# Заголовок», чтобы работало сравнение по разделам.
 */
public final class TextExtractor {
    private static final int OCR_MAX_PAGES = 50;
    private static final float OCR_DPI = 200;
    private static final long OCR_PAGE_TIMEOUT_SECONDS = 30;

    public enum Kind { DOCX, PDF, TEXT }
    public record Extracted(Kind kind, String text, String extension) {}

    public Extracted extract(String filename, byte[] data) {
        if (data.length == 0) throw new ApiException(415, "unsupported-file", "Неподдерживаемый файл", "Файл пуст");
        if (startsWith(data, "%PDF")) return new Extracted(Kind.PDF, pdf(data), "pdf");
        if (data.length > 3 && data[0] == 'P' && data[1] == 'K') return new Extracted(Kind.DOCX, docx(data), "docx");
        String name = filename == null ? "" : filename.toLowerCase();
        String ext = name.endsWith(".md") ? "md" : "txt";
        return new Extracted(Kind.TEXT, text(data), ext);
    }

    private static boolean startsWith(byte[] d, String s) {
        byte[] p = s.getBytes(StandardCharsets.US_ASCII);
        if (d.length < p.length) return false;
        for (int i = 0; i < p.length; i++) if (d[i] != p[i]) return false;
        return true;
    }

    private String text(byte[] data) {
        try {
            String s = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(data)).toString();
            for (int i = 0; i < Math.min(s.length(), 4096); i++) {
                char ch = s.charAt(i);
                if (ch == 0 || (ch < 32 && ch != '\n' && ch != '\r' && ch != '\t')) throw unsupported("Файл не является текстовым");
            }
            return s;
        } catch (CharacterCodingException e) {
            throw unsupported("Текст должен быть в кодировке UTF-8");
        }
    }

    private String pdf(byte[] data) {
        try (PDDocument doc = PDDocument.load(data)) {
            PDFTextStripper stripper = new PDFTextStripper();
            PDFRenderer renderer = new PDFRenderer(doc);
            StringBuilder result = new StringBuilder();
            boolean usedOcr = false;
            for (int page = 0; page < doc.getNumberOfPages(); page++) {
                stripper.setStartPage(page + 1);
                stripper.setEndPage(page + 1);
                String pageText = stripper.getText(doc);
                if (pageText == null || pageText.isBlank()) {
                    if (doc.getNumberOfPages() > OCR_MAX_PAGES)
                        throw unsupported("Сканированный PDF превышает лимит распознавания: не более " + OCR_MAX_PAGES + " страниц");
                    pageText = ocrPage(renderer, page);
                    usedOcr = true;
                }
                result.append(pageText).append('\n');
            }
            String extracted = result.toString().strip();
            if (extracted.isBlank()) throw unsupported(usedOcr ? "В PDF не удалось распознать текст" : "В PDF нет текста");
            return extracted;
        } catch (ApiException e) { throw e; }
        catch (Exception e) { throw unsupported("Не удалось прочитать PDF"); }
    }

    private String ocrPage(PDFRenderer renderer, int page) {
        Path image = null, outputBase = null, errorLog = null;
        Process process = null;
        try {
            image = Files.createTempFile("versadoc-ocr-", ".png");
            outputBase = Files.createTempFile("versadoc-ocr-", "");
            Files.delete(outputBase);
            errorLog = Files.createTempFile("versadoc-ocr-", ".log");

            if (!javax.imageio.ImageIO.write(renderer.renderImageWithDPI(page, OCR_DPI), "png", image.toFile()))
                throw new IOException("Не удалось создать изображение страницы");

            try {
                process = new ProcessBuilder("tesseract", image.toString(), outputBase.toString(), "-l", "rus+eng", "--psm", "3")
                        .redirectError(errorLog.toFile())
                        .start();
            } catch (IOException e) {
                throw new ApiException(503, "ocr-unavailable", "Сервис распознавания недоступен", "Установите Tesseract OCR с языковыми данными rus и eng");
            }
            if (!process.waitFor(OCR_PAGE_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                process.waitFor();
                throw new ApiException(422, "ocr-timeout", "Не удалось распознать PDF", "Превышено время распознавания страницы");
            }
            if (process.exitValue() != 0)
                throw new ApiException(503, "ocr-failed", "Сервис распознавания недоступен", "Tesseract завершился с ошибкой");

            Path recognized = Path.of(outputBase + ".txt");
            if (!Files.exists(recognized)) return "";
            String text = Files.readString(recognized, StandardCharsets.UTF_8);
            Files.deleteIfExists(recognized);
            return text;
        } catch (ApiException e) {
            throw e;
        } catch (IOException e) {
            throw unsupported("Не удалось распознать сканированный PDF");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(503, "ocr-interrupted", "Распознавание прервано", "Повторите загрузку позже");
        } finally {
            if (process != null && process.isAlive()) process.destroyForcibly();
            deleteTemp(image);
            deleteTemp(outputBase);
            deleteTemp(errorLog);
            if (outputBase != null) deleteTemp(Path.of(outputBase + ".txt"));
        }
    }

    private static void deleteTemp(Path path) {
        if (path == null) return;
        try { Files.deleteIfExists(path); }
        catch (IOException e) { System.err.println("Не удалось удалить временный OCR-файл " + path + ": " + e.getMessage()); }
    }

    private String docx(byte[] data) {
        try (ZipInputStream zin = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry e;
            byte[] xml = null;
            while ((e = zin.getNextEntry()) != null) {
                if (e.getName().equals("word/document.xml")) { xml = zin.readNBytes(50_000_000); break; }
            }
            if (xml == null) throw unsupported("Файл не является документом DOCX");
            DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
            f.setNamespaceAware(true);
            f.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);     // защита от XXE
            Document doc = f.newDocumentBuilder().parse(new ByteArrayInputStream(xml));
            NodeList paragraphs = doc.getElementsByTagNameNS("*", "p");
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < paragraphs.getLength(); i++) {
                Element p = (Element) paragraphs.item(i);
                String line = paragraphText(p).strip();
                if (line.isEmpty()) continue;
                boolean heading = false;
                NodeList styles = p.getElementsByTagNameNS("*", "pStyle");
                if (styles.getLength() > 0) {
                    String v = ((Element) styles.item(0)).getAttributeNS("*", "val");
                    if (v.isEmpty()) v = ((Element) styles.item(0)).getAttribute("w:val");
                    String lv = v.toLowerCase();
                    heading = lv.startsWith("heading") || lv.startsWith("заголовок") || lv.equals("title");
                }
                sb.append(heading ? "# " : "").append(line).append('\n');
            }
            String t = sb.toString();
            if (t.isBlank()) throw unsupported("В документе DOCX нет текста");
            return t;
        } catch (ApiException e) { throw e; }
        catch (Exception e) { throw unsupported("Не удалось прочитать DOCX"); }
    }

    private static String paragraphText(Element p) {
        StringBuilder sb = new StringBuilder();
        NodeList kids = p.getElementsByTagNameNS("*", "*");
        for (int i = 0; i < kids.getLength(); i++) {
            Node n = kids.item(i);
            String ln = n.getLocalName();
            if ("t".equals(ln)) sb.append(n.getTextContent());
            else if ("tab".equals(ln)) sb.append(' ');
            else if ("br".equals(ln)) sb.append(' ');
        }
        return sb.toString();
    }

    private static ApiException unsupported(String detail) { return new ApiException(415, "unsupported-file", "Неподдерживаемый файл", detail); }
}
