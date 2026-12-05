// S11: injected into a simulator app with DYLD_INSERT_LIBRARIES; answers the system proxy
// lookups with TWINRUN_PROXY (host:port) so the app's own traffic goes to the mock.
#include <CoreFoundation/CoreFoundation.h>
#include <stdlib.h>
#include <string.h>

#define INTERPOSE(replacement, original) \
  __attribute__((used)) static struct { const void *r; const void *o; } interpose_##original \
  __attribute__((section("__DATA,__interpose"))) = {(const void *)replacement, (const void *)original};

static CFDictionaryRef twinrun_proxies(void) {
  const char *proxy = getenv("TWINRUN_PROXY");
  const char *colon = proxy ? strrchr(proxy, ':') : NULL;
  if (!colon) return NULL;
  CFStringRef host = CFStringCreateWithBytes(NULL, (const UInt8 *)proxy, colon - proxy, kCFStringEncodingUTF8, false);
  int port = atoi(colon + 1);
  CFNumberRef portNumber = CFNumberCreate(NULL, kCFNumberIntType, &port);
  int on = 1;
  CFNumberRef enabled = CFNumberCreate(NULL, kCFNumberIntType, &on);
  const void *keys[] = {CFSTR("HTTPEnable"), CFSTR("HTTPProxy"), CFSTR("HTTPPort"), CFSTR("HTTPSEnable"), CFSTR("HTTPSProxy"), CFSTR("HTTPSPort")};
  const void *values[] = {enabled, host, portNumber, enabled, host, portNumber};
  CFDictionaryRef proxies = CFDictionaryCreate(NULL, keys, values, 6, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFRelease(host); CFRelease(portNumber); CFRelease(enabled);
  return proxies;
}

typedef const void *SCDynamicStoreRef;
extern CFDictionaryRef SCDynamicStoreCopyProxies(SCDynamicStoreRef store);
extern CFDictionaryRef CFNetworkCopySystemProxySettings(void);

static CFDictionaryRef copy_proxies(SCDynamicStoreRef store) {
  CFDictionaryRef proxies = twinrun_proxies();
  return proxies ? proxies : SCDynamicStoreCopyProxies(store);
}

static CFDictionaryRef copy_system_proxy_settings(void) {
  CFDictionaryRef proxies = twinrun_proxies();
  return proxies ? proxies : CFNetworkCopySystemProxySettings();
}

extern CFDictionaryRef SCDynamicStoreCopyProxiesWithOptions(SCDynamicStoreRef store, CFDictionaryRef options);
static CFDictionaryRef copy_proxies_with_options(SCDynamicStoreRef store, CFDictionaryRef options) {
  CFDictionaryRef proxies = twinrun_proxies();
  return proxies ? proxies : SCDynamicStoreCopyProxiesWithOptions(store, options);
}

INTERPOSE(copy_proxies, SCDynamicStoreCopyProxies)
INTERPOSE(copy_proxies_with_options, SCDynamicStoreCopyProxiesWithOptions)
INTERPOSE(copy_system_proxy_settings, CFNetworkCopySystemProxySettings)
