#include "server.h"

#include <signal.h>
#include <stdio.h>
#include <unistd.h>

static volatile sig_atomic_t running = 1;

static void stop(int signal_number)
{
    (void)signal_number;
    running = 0;
}

int main(int argc, char **argv)
{
    if (argc < 2 || argc > 4) {
        fprintf(stderr, "Usage: %s INTERNAL [MICROSD [ADDRESS:PORT]]\n", argv[0]);
        return 1;
    }

    const char *address = argc == 4 ? argv[3] : "127.0.0.1:8080";
    struct mg_context *server = start_server(address, argv[1], argc >= 3 ? argv[2] : NULL);
    if (!server) {
        fprintf(stderr, "Could not start the file server on %s\n", address);
        return 1;
    }

    signal(SIGINT, stop);
    signal(SIGTERM, stop);
    printf("http://%s\n", address);
    fflush(stdout);
    while (running)
        sleep(1);
    stop_server(server);
    return 0;
}
