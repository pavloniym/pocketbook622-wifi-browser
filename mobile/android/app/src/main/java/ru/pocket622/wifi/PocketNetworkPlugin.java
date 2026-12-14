package ru.pocket622.wifi;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.os.SystemClock;
import android.util.Xml;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.CRC32;
import java.util.zip.CheckedInputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipFile;
import javax.net.ssl.SSLException;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserException;

@CapacitorPlugin(name = "PocketNetwork")
public class PocketNetworkPlugin extends Plugin {
    private static final long BOOK_LIMIT = 256L * 1024 * 1024;
    private static final int TEXT_LIMIT = 4 * 1024 * 1024;
    private static final int BUFFER_SIZE = 16384;
    private static final int CONNECT_TIMEOUT = 10000;
    private static final int READ_TIMEOUT = 20000;
    private static final int MAX_REDIRECTS = 5;

    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private final AtomicBoolean pickerOpen = new AtomicBoolean();

    @PluginMethod
    public void get(PluginCall call) {
        execute(call, () -> {
            URL address = url(required(call, "url"));
            boolean fromReader = address.getProtocol().equals("http");
            if (fromReader) {
                requireLocalReader(address);
                String path = address.getPath();
                if (!path.equals("/api/volumes") && !path.equals("/api/files")) {
                    throw new IllegalArgumentException("Этот маршрут PocketBook недоступен.");
                }
            }

            Integer maxBytes = call.getInt("maxBytes", TEXT_LIMIT);
            if (maxBytes == null || maxBytes < 1 || maxBytes > TEXT_LIMIT) {
                throw new IllegalArgumentException("Недопустимый размер ответа.");
            }

            Integer timeout = call.getInt("timeoutMs", READ_TIMEOUT);
            if (timeout == null || timeout < 1000 || timeout > 30000) {
                throw new IllegalArgumentException("Недопустимое время ожидания.");
            }

            try (Connection response = openGet(address, fromReader, timeout)) {
                JSObject result = new JSObject();
                result.put("status", response.status);
                result.put("data", readText(response, maxBytes));
                result.put("url", response.http.getURL().toExternalForm());
                return result;
            }
        });
    }

    @PluginMethod
    public void transfer(PluginCall call) {
        execute(call, () -> {
            URL source = url(required(call, "url"));
            if (!source.getProtocol().equals("https")) {
                throw new IllegalArgumentException("Для скачивания укажите зеркало HTTPS.");
            }

            String format = required(call, "format");
            if (!format.equals("fb2") && !format.equals("epub") && !format.equals("mobi")) {
                throw new IllegalArgumentException("Неизвестный формат книги.");
            }
            String name = required(call, "name");
            if (format.equals("fb2")) name = name.replaceFirst("(?i)\\.fb2\\.zip$", ".fb2");
            URL destination = uploadTarget(call, name, true);

            File temporary = File.createTempFile("pocketbook-", ".book", getContext().getCacheDir());
            File book = temporary;
            try {
                download(source, temporary);
                if (format.equals("fb2") && isZip(temporary)) {
                    book = File.createTempFile("pocketbook-", ".fb2", getContext().getCacheDir());
                    extractFb2(temporary, book);
                }
                verifyFormat(book, format);
                try {
                    upload(destination, book);
                } catch (IOException error) {
                    throw new UploadException(error);
                }
                JSObject result = new JSObject();
                result.put("bytes", book.length());
                return result;
            } finally {
                if (book != temporary) book.delete();
                temporary.delete();
            }
        });
    }

    @PluginMethod
    public void mutate(PluginCall call) {
        execute(call, () -> {
            String operation = required(call, "operation");
            Uri.Builder destination = readerTarget(call, "/api/" + operation, required(call, "path"));
            switch (operation) {
                case "rename":
                    destination.appendQueryParameter("name", fileName(required(call, "name")));
                    break;
                case "move":
                    destination.appendQueryParameter("toVolume", volume(call, "toVolume"));
                    destination.appendQueryParameter("toPath", call.getString("toPath", ""));
                    break;
                case "delete":
                    break;
                default:
                    throw new IllegalArgumentException("Эта файловая операция недоступна.");
            }

            HttpURLConnection http = connect(url(destination.toString()));
            try {
                http.setRequestMethod("POST");
                http.setRequestProperty("X-PocketBook", "1");
                int status = http.getResponseCode();
                if (status != 204) throw readerError(http, status);
                return new JSObject();
            } finally {
                http.disconnect();
            }
        });
    }

    @PluginMethod
    public void uploadLocal(PluginCall call) {
        try {
            readerTarget(call, "/api/upload", call.getString("path", ""));
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            openPicker(call, intent, "onUploadPicked");
        } catch (IllegalArgumentException error) {
            rejectOperation(call, error);
        }
    }

    @ActivityCallback
    private void onUploadPicked(PluginCall call, ActivityResult result) {
        Uri selection = pickedUri(call, result);
        if (selection == null) return;

        execute(call, () -> {
            ContentResolver resolver = getContext().getContentResolver();
            String name = displayName(resolver, selection);
            URL destination = uploadTarget(call, name, false);
            File temporary = File.createTempFile("pocketbook-", ".upload", getContext().getCacheDir());
            try {
                try (
                    InputStream input = resolver.openInputStream(selection);
                    OutputStream output = new BufferedOutputStream(new FileOutputStream(temporary))
                ) {
                    if (input == null) throw new IOException("Не удалось открыть выбранный файл.");
                    copy(input, output, BOOK_LIMIT, 150000);
                }
                if (temporary.length() == 0) throw new IOException("Выбранный файл пуст.");
                upload(destination, temporary);
                JSObject resultData = new JSObject();
                resultData.put("name", name);
                resultData.put("bytes", temporary.length());
                return resultData;
            } finally {
                temporary.delete();
            }
        });
    }

    @PluginMethod
    public void downloadLocal(PluginCall call) {
        try {
            readerTarget(call, "/api/download", required(call, "path"));
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/octet-stream")
                .putExtra(Intent.EXTRA_TITLE, fileName(required(call, "name")))
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            openPicker(call, intent, "onDownloadPicked");
        } catch (IllegalArgumentException error) {
            rejectOperation(call, error);
        }
    }

    @ActivityCallback
    private void onDownloadPicked(PluginCall call, ActivityResult result) {
        Uri selection = pickedUri(call, result);
        if (selection == null) return;

        execute(call, () -> {
            URL address = url(readerTarget(call, "/api/download", required(call, "path")).toString());
            ContentResolver resolver = getContext().getContentResolver();
            try (Connection response = openGet(address, true, READ_TIMEOUT)) {
                if (response.status != 200) throw readerError(response.http, response.status);
                checkLength(response.http, BOOK_LIMIT);
                long expected = response.http.getContentLengthLong();
                long bytes;
                try (
                    InputStream input = new BufferedInputStream(response.http.getInputStream());
                    OutputStream output = resolver.openOutputStream(selection, "wt")
                ) {
                    if (output == null) throw new IOException("Не удалось открыть выбранное место сохранения.");
                    bytes = copy(input, output, BOOK_LIMIT, 150000);
                    if (expected >= 0 && bytes != expected) throw new IOException("Скачивание файла прервалось.");
                }
                JSObject resultData = new JSObject();
                resultData.put("bytes", bytes);
                return resultData;
            } catch (IOException | SecurityException error) {
                // ACTION_CREATE_DOCUMENT creates a new entry, even when the name already exists.
                if (!discardIncompleteDocument(resolver, selection)) {
                    throw new IOException(operationMessage(error) + " Возможно, на телефоне остался неполный файл.");
                }
                throw error;
            }
        });
    }

    private static boolean discardIncompleteDocument(ContentResolver resolver, Uri selection) {
        try {
            return DocumentsContract.deleteDocument(resolver, selection);
        } catch (IOException | RuntimeException error) {
            return false;
        }
    }

    private void openPicker(PluginCall call, Intent intent, String callback) {
        if (!pickerOpen.compareAndSet(false, true)) {
            call.reject("Сначала завершите выбор файла.", "PICKER_BUSY");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                startActivityForResult(call, intent, callback);
            } catch (RuntimeException error) {
                pickerOpen.set(false);
                call.reject("Android не смог открыть системный выбор файлов.", "PICKER_UNAVAILABLE");
            }
        });
    }

    private Uri pickedUri(PluginCall call, ActivityResult result) {
        pickerOpen.set(false);
        if (call == null) return null;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.reject("Выбор файла отменён.", "CANCELLED");
            return null;
        }
        return uri;
    }

    private static String displayName(ContentResolver resolver, Uri selection) throws IOException {
        try (Cursor cursor = resolver.query(selection, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (column >= 0) {
                    String name = cursor.getString(column);
                    if (name != null && !name.isEmpty()) return fileName(name);
                }
            }
        }
        throw new IOException("Android не сообщил имя выбранного файла.");
    }

    private static final class UploadException extends IOException {
        private UploadException(IOException error) {
            super(error.getMessage(), error);
        }
    }

    private interface Operation {
        JSObject run() throws IOException;
    }

    private void execute(PluginCall call, Operation operation) {
        executor.execute(() -> {
            try {
                call.resolve(operation.run());
            } catch (UploadException error) {
                call.reject(operationMessage(error.getCause()), "UPLOAD_FAILED");
            } catch (IllegalArgumentException | IOException | SecurityException error) {
                rejectOperation(call, error);
            }
        });
    }

    private static void rejectOperation(PluginCall call, Exception error) {
        String code = "OPERATION_FAILED";
        if (error instanceof SocketTimeoutException) code = "TIMEOUT";
        else if (error instanceof SSLException) code = "TLS_ERROR";
        else if (error instanceof UnknownHostException || error instanceof ConnectException
            || error instanceof NoRouteToHostException) code = "NETWORK_ERROR";
        else if (error instanceof SecurityException) code = "FILE_ACCESS_DENIED";
        else if (error instanceof IllegalArgumentException) code = "INVALID_INPUT";
        call.reject(operationMessage(error), code);
    }

    private static String operationMessage(Throwable error) {
        if (error instanceof SocketTimeoutException) return "Не дождались ответа. Проверьте соединение и повторите.";
        if (error instanceof SSLException) return "Защищённое соединение с каталогом не удалось установить.";
        if (error instanceof UnknownHostException) return "Не удалось найти сервер. Проверьте адрес и интернет.";
        if (error instanceof ConnectException || error instanceof NoRouteToHostException)
            return "Не удалось подключиться. Проверьте адрес и сеть.";
        if (error instanceof SecurityException) return "Android запретил доступ к выбранному файлу.";
        String message = error.getMessage();
        return message == null || message.trim().isEmpty() ? "Не удалось выполнить операцию." : message;
    }

    private static Uri.Builder readerTarget(PluginCall call, String endpoint, String path) {
        URL reader = url(required(call, "reader"));
        requireLocalReader(reader);
        if ((!reader.getPath().isEmpty() && !reader.getPath().equals("/")) || reader.getQuery() != null) {
            throw new IllegalArgumentException("Укажите адрес PocketBook без пути и параметров.");
        }
        return new Uri.Builder()
            .scheme("http")
            .encodedAuthority(reader.getAuthority())
            .path(endpoint)
            .appendQueryParameter("volume", volume(call, "volume"))
            .appendQueryParameter("path", path);
    }

    private static URL uploadTarget(PluginCall call, String name, boolean createFolders) {
        Uri.Builder target = readerTarget(call, "/api/upload", call.getString("path", ""))
            .appendQueryParameter("name", fileName(name));
        if (createFolders) target.appendQueryParameter("create", "1");
        return url(target.build().toString());
    }

    private static String fileName(String name) {
        if (name.trim().isEmpty() || name.getBytes(StandardCharsets.UTF_8).length > 255) {
            throw new IllegalArgumentException("Укажите имя файла длиной до 255 байт.");
        }
        return name;
    }

    private static String volume(PluginCall call, String field) {
        String volume = required(call, field);
        if (!volume.equals("internal") && !volume.equals("sd")) {
            throw new IllegalArgumentException("Выберите накопитель PocketBook.");
        }
        return volume;
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    private static String required(PluginCall call, String key) {
        String value = call.getString(key);
        if (value == null || value.trim().isEmpty()) {
            throw new IllegalArgumentException("Не заполнено поле " + key + ".");
        }
        return value;
    }

    private static URL url(String value) {
        try {
            URI uri = URI.create(value);
            String scheme = uri.getScheme();
            if ((!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) ||
                uri.getHost() == null || uri.getRawUserInfo() != null || uri.getRawFragment() != null ||
                uri.getPort() > 65535) {
                throw new IllegalArgumentException();
            }
            return uri.toURL();
        } catch (IllegalArgumentException | IOException error) {
            throw new IllegalArgumentException("Некорректный адрес HTTP(S).");
        }
    }

    private static void requireLocalReader(URL url) {
        String[] parts = url.getHost().split("\\.", -1);
        if (!url.getProtocol().equals("http") || parts.length != 4) {
            throw new IllegalArgumentException("Укажите локальный IPv4-адрес PocketBook.");
        }

        int[] ip = new int[4];
        for (int i = 0; i < ip.length; i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}")) {
                throw new IllegalArgumentException("Укажите локальный IPv4-адрес PocketBook.");
            }
            ip[i] = Integer.parseInt(parts[i]);
            if (ip[i] > 255) throw new IllegalArgumentException("Некорректный IPv4-адрес PocketBook.");
        }

        boolean local = ip[0] == 10 ||
            (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31) ||
            (ip[0] == 192 && ip[1] == 168) ||
            (ip[0] == 169 && ip[1] == 254);
        if (!local) throw new IllegalArgumentException("Укажите локальный IPv4-адрес PocketBook.");
    }

    private static HttpURLConnection connect(URL address) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) address.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(CONNECT_TIMEOUT);
        connection.setReadTimeout(READ_TIMEOUT);
        connection.setRequestProperty("Accept-Encoding", "identity");
        connection.setUseCaches(false);
        return connection;
    }

    private static boolean isRedirect(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    private static Connection openGet(URL start, boolean fromReader, int timeout) throws IOException {
        URL address = start;
        for (int redirects = 0; ; redirects++) {
            HttpURLConnection http = connect(address);
            http.setConnectTimeout(Math.min(CONNECT_TIMEOUT, timeout));
            http.setReadTimeout(timeout);
            boolean keepOpen = false;
            try {
                int status = http.getResponseCode();
                if (!isRedirect(status)) {
                    keepOpen = true;
                    return new Connection(http, status);
                }
                if (fromReader || redirects >= MAX_REDIRECTS) {
                    throw new IOException("Слишком много перенаправлений.");
                }

                String location = http.getHeaderField("Location");
                if (location == null) throw new IOException("Сервер не указал адрес перенаправления.");
                address = url(URI.create(address.toExternalForm()).resolve(location).toString());
                if (!address.getProtocol().equals("https")) {
                    throw new IOException("Сервер перенаправил запрос за пределы HTTPS.");
                }
            } finally {
                if (!keepOpen) http.disconnect();
            }
        }
    }

    private static String readText(Connection response, int limit) throws IOException {
        checkLength(response.http, limit);
        InputStream content = response.status < 400 ? response.http.getInputStream() : response.http.getErrorStream();
        if (content == null) return "";
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (InputStream input = content) {
            copy(input, output, limit, 30000);
        }
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void checkLength(HttpURLConnection connection, long limit) throws IOException {
        if (connection.getContentLengthLong() > limit) {
            throw new IOException("Размер ответа превышает допустимый лимит.");
        }
    }

    private static long copy(InputStream input, OutputStream output, long limit, long timeout) throws IOException {
        byte[] buffer = new byte[BUFFER_SIZE];
        long deadline = SystemClock.elapsedRealtime() + timeout;
        long total = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (Thread.currentThread().isInterrupted() || SystemClock.elapsedRealtime() > deadline) {
                throw new IOException("Операция прервана или истекло время ожидания.");
            }
            total += count;
            if (total > limit) throw new IOException("Размер файла превышает допустимый лимит.");
            output.write(buffer, 0, count);
        }
        return total;
    }

    private static void download(URL source, File target) throws IOException {
        try (Connection response = openGet(source, false, READ_TIMEOUT)) {
            if (response.status != 200) throw new IOException("Источник ответил HTTP " + response.status + ".");
            checkLength(response.http, BOOK_LIMIT);
            try (
                InputStream input = new BufferedInputStream(response.http.getInputStream());
                OutputStream output = new BufferedOutputStream(new FileOutputStream(target))
            ) {
                copy(input, output, BOOK_LIMIT, 150000);
            }
            long expectedLength = response.http.getContentLengthLong();
            if (target.length() == 0 || (expectedLength >= 0 && target.length() != expectedLength)) {
                throw new IOException("Получен пустой или неполный файл.");
            }
        }
    }

    private static int readHeader(File file, byte[] header) throws IOException {
        int total = 0;
        try (InputStream input = new FileInputStream(file)) {
            while (total < header.length) {
                int count = input.read(header, total, header.length - total);
                if (count < 0) break;
                total += count;
            }
        }
        return total;
    }

    private static boolean isZip(File file) throws IOException {
        byte[] header = new byte[4];
        return readHeader(file, header) == 4
            && header[0] == 'P' && header[1] == 'K' && header[2] == 3 && header[3] == 4;
    }

    private static void extractFb2(File archive, File target) throws IOException {
        // Only the ASCII extension matters. Older ZIPs may have non-UTF-8 filenames.
        try (ZipFile zip = new ZipFile(archive, StandardCharsets.ISO_8859_1)) {
            ZipEntry book = null;
            Enumeration<? extends ZipEntry> entries = zip.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                if (entry.isDirectory() || !entry.getName().toLowerCase(Locale.ROOT).endsWith(".fb2")) continue;
                if (book != null) throw new IOException("В архиве несколько книг FB2.");
                book = entry;
            }
            if (book == null) throw new IOException("В архиве нет книги FB2.");
            if (book.getSize() > BOOK_LIMIT) throw new IOException("Размер книги превышает допустимый лимит.");

            CRC32 crc = new CRC32();
            try (
                InputStream input = new CheckedInputStream(zip.getInputStream(book), crc);
                OutputStream output = new BufferedOutputStream(new FileOutputStream(target))
            ) {
                long bytes = copy(input, output, BOOK_LIMIT, 150000);
                if (bytes != book.getSize() || crc.getValue() != book.getCrc()) {
                    throw new IOException("Книга в архиве повреждена.");
                }
            }
        } catch (ZipException error) {
            throw new IOException("Не удалось распаковать архив с книгой.", error);
        }
    }

    private static boolean isFb2(File file) throws IOException {
        byte[] header = new byte[BUFFER_SIZE];
        int length = readHeader(file, header);
        try {
            XmlPullParser parser = Xml.newPullParser();
            parser.setInput(new ByteArrayInputStream(header, 0, length), null);
            return parser.nextTag() == XmlPullParser.START_TAG && "FictionBook".equals(parser.getName());
        } catch (XmlPullParserException | IOException error) {
            return false;
        }
    }

    private static void verifyFormat(File file, String format) throws IOException {
        if (format.equals("fb2")) {
            if (!isFb2(file)) throw new IOException("Источник не вернул книгу в формате FB2.");
            return;
        }

        byte[] header = new byte[68];
        boolean valid = format.equals("mobi")
            ? readHeader(file, header) == 68 && new String(header, 60, 8, StandardCharsets.US_ASCII).equals("BOOKMOBI")
            : isZip(file);
        if (!valid) throw new IOException("Источник вернул файл в другом формате.");
    }

    private static void upload(URL target, File book) throws IOException {
        HttpURLConnection http = connect(target);
        try {
            http.setRequestMethod("POST");
            http.setDoOutput(true);
            http.setRequestProperty("Content-Type", "application/octet-stream");
            http.setRequestProperty("X-PocketBook", "1");
            http.setFixedLengthStreamingMode(book.length());
            try (
                InputStream input = new BufferedInputStream(new FileInputStream(book));
                OutputStream output = new BufferedOutputStream(http.getOutputStream())
            ) {
                copy(input, output, BOOK_LIMIT, 150000);
            }
            int status = http.getResponseCode();
            if (status != 201) throw readerError(http, status);
        } finally {
            http.disconnect();
        }
    }

    private static IOException readerError(HttpURLConnection http, int status) {
        String message = "PocketBook ответил HTTP " + status + ".";
        try {
            String detail = new JSONObject(readText(new Connection(http, status), 16384)).optString("error");
            if (!detail.isEmpty()) message = detail;
        } catch (Exception ignored) {
            // Keep the HTTP status when the server does not return a JSON error.
        }
        return new IOException(message);
    }

    private static final class Connection implements AutoCloseable {
        private final HttpURLConnection http;
        private final int status;

        private Connection(HttpURLConnection http, int status) {
            this.http = http;
            this.status = status;
        }

        @Override
        public void close() {
            http.disconnect();
        }
    }
}
