#ifndef POCKETBOOK_SERVER_H
#define POCKETBOOK_SERVER_H

struct mg_context;
struct mg_context *start_server(const char *listen, const char *internal, const char *sd);
void stop_server(struct mg_context *server);

#endif
