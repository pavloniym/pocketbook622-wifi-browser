#include "server.h"
#include <inkview.h>

#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <stdio.h>
#include <string.h>

static struct mg_context *server;
static ifont *heading;
static ifont *body;
static char address[INET_ADDRSTRLEN];
static const char *startup_error;
static int attempted;
static int wifi_started;
static unsigned address_checks;

static int find_address(void)
{
    struct ifaddrs *interfaces;
    if (getifaddrs(&interfaces))
        return 0;

    const iv_netinfo *network = NetInfo();
    const char *selected = network && network->connected ? network->device : "";
    int found = 0;
    struct ifaddrs *entry;
    for (entry = interfaces; entry; entry = entry->ifa_next) {
        if (!entry->ifa_addr || entry->ifa_addr->sa_family != AF_INET ||
            !(entry->ifa_flags & IFF_UP) || (entry->ifa_flags & IFF_LOOPBACK) ||
            (*selected && strcmp(selected, entry->ifa_name)))
            continue;
        const struct sockaddr_in *ipv4 = (const struct sockaddr_in *)entry->ifa_addr;
        if (inet_ntop(AF_INET, &ipv4->sin_addr, address, sizeof(address))) {
            found = 1;
            break;
        }
    }

    freeifaddrs(interfaces);
    return found;
}

static void center(int y, int height, const char *text)
{
    DrawTextRect(24, y, ScreenWidth() - 48, height, text, ALIGN_CENTER | VALIGN_MIDDLE);
}

static void paint(const char *error)
{
    ClearScreen();
    SetFont(heading, BLACK);
    center(48, 65, "PocketBook Wi-Fi");
    SetFont(body, BLACK);

    if (server) {
        char url[64];
        snprintf(url, sizeof(url), "http://%s:8080", address);
        center(142, 60, "Open on a device on the same Wi-Fi:");
        SetFont(heading, BLACK);
        center(211, 60, url);
    } else {
        center(150, 100, error ? error : "Connecting to Wi-Fi...");
    }

    int button_y = ScreenHeight() - 125;
    DrawRect(70, button_y, ScreenWidth() - 140, 62, BLACK);
    center(button_y, 62, "Close");
    FullUpdate();
}

static void stop_wifi(void)
{
    if (!wifi_started)
        return;

    wifi_started = 0;
    NetDisconnect();
    WiFiPower(0);
}

static void wait_for_address(void)
{
    if (!wifi_started)
        return;

    if (!find_address()) {
        if (++address_checks < 21) {
            SetHardTimer("PocketBook Wi-Fi address", wait_for_address, 500);
            return;
        }
        startup_error = "No Wi-Fi address. Check the saved network.";
        stop_wifi();
        paint(startup_error);
        return;
    }

    char listen[64];
    snprintf(listen, sizeof(listen), "%s:8080", address);
    server = start_server(listen, FLASHDIR, SDCARDDIR);
    if (!server) {
        startup_error = "Could not start the file server.";
        stop_wifi();
    }
    paint(startup_error);
}

static void connect_and_start(void)
{
    if (attempted)
        return;
    attempted = 1;
    wifi_started = 1;
    WiFiPower(1);
    if (!find_address())
        NetConnect(NULL);
    wait_for_address();
}

static int handle_event(int type, int first, int second)
{
    switch (type) {
    case EVT_INIT:
        heading = OpenFont("LiberationSans-Bold", 32, 1);
        body = OpenFont("LiberationSans", 22, 1);
        if (!heading)
            heading = GetThemeFont("header", "default");
        if (!body)
            body = GetThemeFont("menu", "default");
        break;
    case EVT_SHOW:
        paint(startup_error);
        if (!attempted)
            SetHardTimer("PocketBook Wi-Fi startup", connect_and_start, 100);
        break;
    case EVT_KEYRELEASE:
        if (first == KEY_BACK || first == KEY_OK)
            CloseApp();
        break;
    case EVT_POINTERUP:
        if (first >= 70 && first <= ScreenWidth() - 70 &&
            second >= ScreenHeight() - 125 && second <= ScreenHeight() - 63)
            CloseApp();
        break;
    case EVT_EXIT:
        ClearTimer(connect_and_start);
        ClearTimer(wait_for_address);
        stop_server(server);
        stop_wifi();
        break;
    }

    return 0;
}

int main(void)
{
    InkViewMain(handle_event);
    return 0;
}
