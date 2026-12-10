#define _GNU_SOURCE
#include "server.h"
#include "civetweb.h"
#include "assets.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <limits.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#include <utime.h>

#define UPLOAD_LIMIT (256L * 1024 * 1024)

static char internal_root[PATH_MAX];
static char sd_root[PATH_MAX];
static char bound_host[64];
static pthread_mutex_t mutation_lock = PTHREAD_MUTEX_INITIALIZER;

static void json_string(struct mg_connection *conn, const char *value)
{
    mg_write(conn, "\"", 1);
    const char *start = value;
    for (; *value; value++) {
        unsigned char ch = *value;
        if (ch >= 32 && ch != '\\' && ch != '"')
            continue;
        mg_write(conn, start, value - start);
        if (ch < 32)
            mg_printf(conn, "\\u%04x", ch);
        else
            mg_printf(conn, "\\%c", ch);
        start = value + 1;
    }
    mg_write(conn, start, value - start);
    mg_write(conn, "\"", 1);
}

static int error_response(struct mg_connection *conn, int status, const char *message)
{
    if (mg_response_header_start(conn, status) == 0) {
        mg_response_header_add(conn, "Content-Type", "application/json; charset=utf-8", -1);
        mg_response_header_add(conn, "Connection", "close", -1);
        mg_response_header_send(conn);
        mg_write(conn, "{\"error\":", 9);
        json_string(conn, message);
        mg_write(conn, "}", 1);
    }
    return status;
}

static int public_name(const char *name)
{
    return *name && *name != '.' && !strchr(name, '/') && !strchr(name, '\\')
        && strlen(name) <= 255;
}

static int safe_path(char *output, const char *root, const char *relative, int create)
{
    size_t used = strlen(root);
    memcpy(output, root, used + 1);
    while (*relative) {
        const char *end = strchr(relative, '/');
        size_t length = end ? (size_t)(end - relative) : strlen(relative);
        if (!length || relative[0] == '.' || memchr(relative, '\\', length)
            || length > 255 || used + length + 2 > PATH_MAX)
            return 0;
        if (used == strlen(root) &&
            ((length == 6 && !strncasecmp(relative, "system", 6)) ||
             (length == 12 && !strncasecmp(relative, "applications", 12))))
            return 0;
        output[used++] = '/';
        memcpy(output + used, relative, length);
        used += length;
        output[used] = 0;
        struct stat info;
        if (create && lstat(output, &info) && errno == ENOENT) {
            if (strpbrk(output + used - length, ":*?\"<>|") ||
                output[used - 1] == '.' || output[used - 1] == ' ' ||
                (mkdir(output, 0777) && errno != EEXIST))
                return 0;
        }
        if (lstat(output, &info) || S_ISLNK(info.st_mode) || (create && !S_ISDIR(info.st_mode)))
            return 0;
        relative += length + (end != NULL);
    }
    return 1;
}

static int sd_available(void)
{
    if (!sd_root[0])
        return 0;
    struct stat card, parent;
    if (stat(sd_root, &card) || !S_ISDIR(card.st_mode))
        return 0;
    if (strcmp(sd_root, "/mnt/ext2"))
        return 1;
    return stat("/mnt", &parent) == 0 && parent.st_dev != card.st_dev;
}

static int list_files(struct mg_connection *conn, const char *folder, int at_root)
{
    DIR *dir = opendir(folder);
    if (!dir)
        return error_response(conn, 404, "Папка недоступна");

    mg_response_header_start(conn, 200);
    mg_response_header_add(conn, "Content-Type", "application/json; charset=utf-8", -1);
    mg_response_header_add(conn, "Connection", "close", -1);
    mg_response_header_send(conn);
    mg_write(conn, "[", 1);

    struct dirent *entry;
    int first = 1;
    while ((entry = readdir(dir))) {
        if (!public_name(entry->d_name) ||
            (at_root && (!strcasecmp(entry->d_name, "system") || !strcasecmp(entry->d_name, "applications"))))
            continue;

        char file[PATH_MAX];
        int length = snprintf(file, sizeof(file), "%s/%s", folder, entry->d_name);
        struct stat info;
        if (length < 0 || (size_t)length >= sizeof(file) || lstat(file, &info)
            || (!S_ISREG(info.st_mode) && !S_ISDIR(info.st_mode)))
            continue;

        char timestamp[32] = "";
        struct tm utc;
        if (gmtime_r(&info.st_mtime, &utc))
            strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%SZ", &utc);
        mg_printf(conn, "%s{\"name\":", first ? "" : ",");
        json_string(conn, entry->d_name);
        mg_printf(conn, ",\"directory\":%s,\"size\":%" PRId64 ",\"modified\":\"%s\"}",
                  S_ISDIR(info.st_mode) ? "true" : "false", (int64_t)info.st_size, timestamp);
        first = 0;
    }

    closedir(dir);
    mg_write(conn, "]", 1);
    return 200;
}

static int download(struct mg_connection *conn, const char *file)
{
    struct stat info;
    if (stat(file, &info) || !S_ISREG(info.st_mode))
        return error_response(conn, 404, "Файл недоступен");

    const unsigned char *name = (const unsigned char *)strrchr(file, '/') + 1;
    char headers[1024] = "Content-Disposition: attachment; filename*=UTF-8''";
    size_t offset = strlen(headers);
    for (; *name && offset + 6 < sizeof(headers); name++)
        offset += snprintf(headers + offset, sizeof(headers) - offset, "%%%02X", *name);
    memcpy(headers + offset, "\r\n", 3);
    mg_send_mime_file2(conn, file, "application/octet-stream", headers);
    return 200;
}

static int host_allowed(struct mg_connection *conn)
{
    const char *host = mg_get_header(conn, "Host");
    if (!host)
        return 0;
    if (!strcasecmp(host, bound_host))
        return 1;
    return !strncmp(bound_host, "127.0.0.1:", 10)
        && !strncasecmp(host, "localhost:", 10)
        && !strcmp(host + 10, bound_host + 10);
}

static int mutation_allowed(struct mg_connection *conn)
{
    const char *marker = mg_get_header(conn, "X-PocketBook");
    return marker && !strcmp(marker, "1") && host_allowed(conn);
}

static int file_name_allowed(const char *name, int at_root)
{
    return public_name(name) && !strpbrk(name, ":*?\"<>|") &&
        name[strlen(name) - 1] != '.' && name[strlen(name) - 1] != ' ' &&
        !(at_root && (!strcasecmp(name, "system") || !strcasecmp(name, "applications")));
}

static int save_result(struct mg_connection *conn, const char *temporary,
                       const char *target, int status)
{
    if (status == 201) {
        struct stat info;
        if (lstat(target, &info) == 0)
            status = 409;
        else if (errno != ENOENT || rename(temporary, target))
            status = 507;
    }

    if (status != 201)
        unlink(temporary);
    if (status == 409)
        return error_response(conn, status, "Файл с таким именем уже существует");
    if (status == 400)
        return error_response(conn, status, "Передача файла прервалась");
    if (status == 507)
        return error_response(conn, status, "Не удалось записать файл. Проверьте свободное место");
    mg_response_header_start(conn, 201);
    mg_response_header_add(conn, "Content-Type", "application/json", -1);
    mg_response_header_add(conn, "Content-Length", "2", -1);
    mg_response_header_send(conn);
    mg_write(conn, "{}", 2);
    return 201;
}

static int upload(struct mg_connection *conn, const struct mg_request_info *request,
                  const char *folder, const char *name)
{
    char target[PATH_MAX], temporary[PATH_MAX];
    if (snprintf(target, sizeof(target), "%s/%s", folder, name) >= (int)sizeof(target) ||
        snprintf(temporary, sizeof(temporary), "%s/.pb-upload-XXXXXX", folder) >= (int)sizeof(temporary))
        return error_response(conn, 400, "Слишком длинный путь");

    int fd = mkstemp(temporary);
    if (fd < 0)
        return error_response(conn, 507, "Не удалось создать файл в этой папке");

    char buffer[16384];
    int64_t remaining = request->content_length;
    int status = 201;
    while (remaining > 0) {
        size_t limit = remaining < (int64_t)sizeof(buffer) ? (size_t)remaining : sizeof(buffer);
        int received = mg_read(conn, buffer, limit);
        if (received <= 0) {
            status = 400;
            break;
        }
        int written = 0;
        while (written < received) {
            ssize_t count = write(fd, buffer + written, received - written);
            if (count < 0 && errno == EINTR)
                continue;
            if (count <= 0) {
                status = 507;
                break;
            }
            written += count;
        }
        if (status != 201)
            break;
        remaining -= received;
    }
    if (status == 201 && fsync(fd))
        status = 507;
    if (close(fd) && status == 201)
        status = 507;

    return save_result(conn, temporary, target, status);
}

static const char *volume_root(const char *volume)
{
    if (!strcmp(volume, "internal"))
        return internal_root;
    return !strcmp(volume, "sd") && sd_available() ? sd_root : NULL;
}

static int upload_request(struct mg_connection *conn, const struct mg_request_info *request,
                          const char *query, const char *root, const char *relative)
{
    char name[256];
    if (mg_get_var(query, strlen(query), "name", name, sizeof(name)) < 0 ||
        !file_name_allowed(name, !*relative))
        return error_response(conn, 400, "Недопустимое имя файла");
    if (request->content_length <= 0 || request->content_length > UPLOAD_LIMIT)
        return error_response(conn, 413, "Размер файла должен быть от 1 байта до 256 МБ");

    char option[2], folder[PATH_MAX];
    int create = mg_get_var(query, strlen(query), "create", option, sizeof(option)) == 1
        && option[0] == '1';
    if (!safe_path(folder, root, relative, create))
        return error_response(conn, 404, "Папка недоступна");
    return upload(conn, request, folder, name);
}

static int storage_response(struct mg_connection *conn, int status)
{
    switch (status) {
    case 0:
        mg_response_header_start(conn, 204);
        mg_response_header_send(conn);
        return 204;
    case EEXIST:
        return error_response(conn, 409, "Файл или папка с таким именем уже существует");
    case EINVAL:
        return error_response(conn, 400, "Папку нельзя переместить внутрь неё самой");
    case ENOENT:
    case ENOTDIR:
        return error_response(conn, 404, "Файл или папка недоступны");
    case ENAMETOOLONG:
        return error_response(conn, 400, "Слишком длинный путь");
    case ENOSPC:
        return error_response(conn, 507, "На накопителе недостаточно места");
    case ENOTSUP:
        return error_response(conn, 422, "В папке обнаружен неподдерживаемый тип файла");
    case EBUSY:
        return error_response(conn, 500, "Копия сохранена, но удалить исходную папку полностью не удалось");
    default:
        return error_response(conn, 500, "Не удалось выполнить операцию с накопителем");
    }
}

static int copy_regular_file(const char *source, const char *target, const struct stat *info)
{
    int input = open(source, O_RDONLY | O_NOFOLLOW);
    if (input < 0)
        return errno;

    int output = open(target, O_WRONLY | O_CREAT | O_EXCL, 0666);
    if (output < 0) {
        int status = errno;
        close(input);
        return status;
    }

    char buffer[16384];
    int status = 0;
    for (;;) {
        ssize_t count = read(input, buffer, sizeof(buffer));
        if (count < 0 && errno == EINTR)
            continue;
        if (count <= 0) {
            if (count < 0)
                status = errno;
            break;
        }
        ssize_t written = 0;
        while (written < count) {
            ssize_t result = write(output, buffer + written, count - written);
            if (result < 0 && errno == EINTR)
                continue;
            if (result <= 0) {
                status = result < 0 ? errno : EIO;
                break;
            }
            written += result;
        }
        if (status)
            break;
    }
    if (!status && fsync(output))
        status = errno;
    if (close(output) && !status)
        status = errno;
    close(input);
    if (!status) {
        struct utimbuf times = {info->st_atime, info->st_mtime};
        utime(target, &times);
    }
    return status;
}

/* A null target removes the tree. Reused buffers keep stack usage low on the reader. */
static int walk_entry(char *source, char *target, unsigned depth)
{
    if (depth >= 64)
        return ENAMETOOLONG;

    struct stat info;
    if (lstat(source, &info))
        return errno;
    if (!S_ISDIR(info.st_mode)) {
        if (!target)
            return unlink(source) ? errno : 0;
        return S_ISREG(info.st_mode) ? copy_regular_file(source, target, &info) : ENOTSUP;
    }

    int fd = open(source, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    if (fd < 0)
        return errno;
    DIR *dir = fdopendir(fd);
    if (!dir) {
        int status = errno;
        close(fd);
        return status;
    }

    int status = 0;
    if (target && mkdir(target, 0777))
        status = errno;
    size_t source_length = strlen(source);
    size_t target_length = target ? strlen(target) : 0;
    while (!status) {
        errno = 0;
        struct dirent *entry = readdir(dir);
        if (!entry) {
            status = errno;
            break;
        }
        if (!strcmp(entry->d_name, ".") || !strcmp(entry->d_name, ".."))
            continue;

        int length = snprintf(source + source_length, PATH_MAX - source_length, "/%s", entry->d_name);
        if (length < 0 || (size_t)length >= PATH_MAX - source_length) {
            status = ENAMETOOLONG;
            break;
        }
        if (target) {
            length = snprintf(target + target_length, PATH_MAX - target_length, "/%s", entry->d_name);
            if (length < 0 || (size_t)length >= PATH_MAX - target_length) {
                status = ENAMETOOLONG;
                break;
            }
        }
        status = walk_entry(source, target, depth + 1);
    }
    source[source_length] = '\0';
    if (target)
        target[target_length] = '\0';
    closedir(dir);
    if (!status && !target && rmdir(source))
        status = errno;
    if (!status && target) {
        struct utimbuf times = {info.st_atime, info.st_mtime};
        utime(target, &times);
    }
    return status;
}

static int remove_entry(char *source)
{
    return walk_entry(source, NULL, 0);
}

static int same_entry(const struct stat *left, const struct stat *right)
{
    return left->st_dev == right->st_dev && left->st_ino == right->st_ino;
}

static int folder_is_inside(char *folder, const struct stat *source)
{
    char *end = folder + strlen(folder);
    char saved = '\0';
    int inside = 0;
    while (end > folder) {
        struct stat info;
        if (!lstat(folder, &info) && same_entry(&info, source)) {
            inside = 1;
            break;
        }
        *end = saved;
        while (end > folder && *--end != '/')
            ;
        saved = *end;
        *end = '\0';
    }
    *end = saved;
    return inside;
}

static int transfer_entry(char *source, const char *folder, const char *target)
{
    char staging[PATH_MAX], staged_entry[PATH_MAX], source_temporary[PATH_MAX];
    size_t parent_length = strrchr(source, '/') - source;
    if (snprintf(staging, sizeof(staging), "%s/.pb-move-XXXXXX", folder) >= (int)sizeof(staging) ||
        snprintf(source_temporary, sizeof(source_temporary), "%.*s/.pb-move-XXXXXX",
                 (int)parent_length, source) >= (int)sizeof(source_temporary))
        return ENAMETOOLONG;
    if (!mkdtemp(staging))
        return errno;

    int status = 0;
    if (snprintf(staged_entry, sizeof(staged_entry), "%s/entry", staging) >= (int)sizeof(staged_entry))
        status = ENAMETOOLONG;
    else
        status = walk_entry(source, staged_entry, 0);

    if (status) {
        remove_entry(staging);
        return status;
    }

    /* Stash the original as a sibling so publish failure can restore its exact name. */
    if (!mkdtemp(source_temporary)) {
        status = errno;
    } else {
        char original[PATH_MAX];
        if (snprintf(original, sizeof(original), "%s/entry", source_temporary) >= (int)sizeof(original)) {
            status = ENAMETOOLONG;
        } else if (rename(source, original)) {
            status = errno;
        } else if (rename(staged_entry, target)) {
            status = errno;
            if (rename(original, source))
                return status;
        } else if (remove_entry(source_temporary)) {
            status = EBUSY;
        }
        rmdir(source_temporary);
    }
    remove_entry(staging);
    return status;
}

static int rename_case(char *source, const char *target)
{
    char temporary[PATH_MAX], entry[PATH_MAX];
    size_t length = strrchr(source, '/') - source;
    if (snprintf(temporary, sizeof(temporary), "%.*s/.pb-rename-XXXXXX",
                 (int)length, source) >= (int)sizeof(temporary))
        return ENAMETOOLONG;
    if (!mkdtemp(temporary))
        return errno;

    int status = 0;
    if (snprintf(entry, sizeof(entry), "%s/entry", temporary) >= (int)sizeof(entry)) {
        status = ENAMETOOLONG;
    } else if (rename(source, entry)) {
        status = errno;
    } else if (rename(entry, target)) {
        status = errno;
        if (rename(entry, source))
            status = EIO;
    }
    rmdir(temporary);
    return status;
}

static int relocate_entry(char *source, char *folder, const char *name)
{
    struct stat info, existing;
    char target[PATH_MAX];

    if (lstat(source, &info))
        return errno;
    if (!S_ISREG(info.st_mode) && !S_ISDIR(info.st_mode))
        return ENOTSUP;
    if (S_ISDIR(info.st_mode) && folder_is_inside(folder, &info))
        return EINVAL;
    if (snprintf(target, sizeof(target), "%s/%s", folder, name) >= (int)sizeof(target))
        return ENAMETOOLONG;
    if (!strcmp(source, target))
        return 0;
    if (!lstat(target, &existing)) {
        if (!same_entry(&info, &existing) || (S_ISREG(info.st_mode) && info.st_nlink > 1))
            return EEXIST;
        /* FAT may treat a single case-only rename as a no-op. */
        return rename_case(source, target);
    }
    if (errno != ENOENT)
        return errno;
    if (!rename(source, target))
        return 0;
    return errno == EXDEV ? transfer_entry(source, folder, target) : errno;
}

static int relocate_request(struct mg_connection *conn, const char *query, char *source,
                            const char *root, int moving)
{
    char folder[PATH_MAX], new_name[256];
    const char *name;
    if (moving) {
        char volume[16], relative[PATH_MAX];
        if (mg_get_var(query, strlen(query), "toVolume", volume, sizeof(volume)) < 0 ||
            mg_get_var(query, strlen(query), "toPath", relative, sizeof(relative)) < 0)
            return error_response(conn, 400, "Укажите папку назначения");
        const char *destination_root = volume_root(volume);
        if (!destination_root || !safe_path(folder, destination_root, relative, 0))
            return error_response(conn, 404, "Папка назначения недоступна");
        root = destination_root;
        name = strrchr(source, '/') + 1;
    } else {
        if (mg_get_var(query, strlen(query), "name", new_name, sizeof(new_name)) < 0)
            return error_response(conn, 400, "Укажите новое имя");
        size_t length = strrchr(source, '/') - source;
        memcpy(folder, source, length);
        folder[length] = '\0';
        name = new_name;
    }
    if (!file_name_allowed(name, !strcmp(folder, root)))
        return error_response(conn, 400, "Недопустимое имя файла или папки");

    struct stat info;
    if (lstat(folder, &info) || !S_ISDIR(info.st_mode))
        return error_response(conn, 404, "Папка назначения недоступна");
    return storage_response(conn, relocate_entry(source, folder, name));
}

static int route(struct mg_connection *conn)
{
    const struct mg_request_info *request = mg_get_request_info(conn);
    const char *uri = request->local_uri;
    const int get = !strcmp(request->request_method, "GET");
    const int post = !strcmp(request->request_method, "POST");
    if (get && !strcmp(uri, "/")) {
        mg_send_http_ok(conn, "text/html; charset=utf-8", index_html_len);
        mg_write(conn, index_html, index_html_len);
        return 200;
    }
    if (get && !strcmp(uri, "/style.css")) {
        mg_send_http_ok(conn, "text/css; charset=utf-8", style_css_len);
        mg_write(conn, style_css, style_css_len);
        return 200;
    }
    if (get && !strcmp(uri, "/app.js")) {
        mg_send_http_ok(conn, "text/javascript; charset=utf-8", app_js_len);
        mg_write(conn, app_js, app_js_len);
        return 200;
    }
    if (get && !strcmp(uri, "/library.js")) {
        mg_send_http_ok(conn, "text/javascript; charset=utf-8", library_js_len);
        mg_write(conn, library_js, library_js_len);
        return 200;
    }
    if (get && !strcmp(uri, "/api/volumes")) {
        const char *volumes = sd_available()
            ? "[{\"id\":\"internal\",\"label\":\"Внутренняя память\"},{\"id\":\"sd\",\"label\":\"Карта microSD\"}]"
            : "[{\"id\":\"internal\",\"label\":\"Внутренняя память\"}]";
        mg_send_http_ok(conn, "application/json; charset=utf-8", strlen(volumes));
        mg_write(conn, volumes, strlen(volumes));
        return 200;
    }

    int listing = get && !strcmp(uri, "/api/files");
    int fetching = get && !strcmp(uri, "/api/download");
    int uploading = post && !strcmp(uri, "/api/upload");
    int renaming = post && !strcmp(uri, "/api/rename");
    int moving = post && !strcmp(uri, "/api/move");
    int deleting = post && !strcmp(uri, "/api/delete");
    if (!listing && !fetching && !uploading && !renaming && !moving && !deleting)
        return error_response(conn, 404, "Страница не найдена");

    const char *query = request->query_string;
    char volume[16], relative[PATH_MAX], resolved[PATH_MAX];
    if (!query || mg_get_var(query, strlen(query), "volume", volume, sizeof(volume)) < 0 ||
        mg_get_var(query, strlen(query), "path", relative, sizeof(relative)) < 0)
        return error_response(conn, 400, "Укажите накопитель и путь");

    const char *root = volume_root(volume);
    if (!root)
        return error_response(conn, 404, "Накопитель недоступен");

    if (listing || fetching) {
        if (!safe_path(resolved, root, relative, 0) || (fetching && !*relative))
            return error_response(conn, 404, "Путь недоступен");
        return listing ? list_files(conn, resolved, !*relative) : download(conn, resolved);
    }

    if (!mutation_allowed(conn))
        return error_response(conn, 403, "Выполните действие из файлового менеджера");

    pthread_mutex_lock(&mutation_lock);
    int status;
    if (uploading)
        status = upload_request(conn, request, query, root, relative);
    else if (!*relative || !safe_path(resolved, root, relative, 0))
        status = error_response(conn, 404, "Путь недоступен");
    else if (deleting)
        status = storage_response(conn, remove_entry(resolved));
    else
        status = relocate_request(conn, query, resolved, root, moving);
    pthread_mutex_unlock(&mutation_lock);
    return status;
}

struct mg_context *start_server(const char *listen, const char *internal, const char *sd)
{
    if (strlen(listen) >= sizeof(bound_host) || !realpath(internal, internal_root))
        return NULL;
    strcpy(bound_host, listen);
    sd_root[0] = 0;
    if (sd && strlen(sd) < sizeof(sd_root))
        strcpy(sd_root, sd);

    const char *options[] = {
        "listening_ports", listen,
        "num_threads", "4",
        "enable_keep_alive", "no",
        "request_timeout_ms", "15000",
        "additional_header",
        "Cache-Control: no-store\r\n"
        "X-Content-Type-Options: nosniff\r\n"
        "Content-Security-Policy: default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        NULL
    };
    mg_init_library(0);
    struct mg_callbacks callbacks = {0};
    callbacks.begin_request = route;
    struct mg_context *server = mg_start(&callbacks, NULL, options);
    if (!server)
        mg_exit_library();
    return server;
}

void stop_server(struct mg_context *server)
{
    if (server) {
        mg_stop(server);
        mg_exit_library();
    }
}
