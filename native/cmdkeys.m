// While Cmd is held, AppKit does not deliver the release of other keys to the window, so a page
// never learns that an arrow was let go: with the joystick fire on Cmd, directions got stuck.
// This module (loaded by electron/main.js) hands those events to the window itself.
#import <AppKit/AppKit.h>
#include <node_api.h>

static id monitor = nil;

static napi_value Install(napi_env env, napi_callback_info info) {
  if (!monitor) {
    monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyUp handler:^NSEvent *(NSEvent *event) {
      if (!(event.modifierFlags & NSEventModifierFlagCommand)) return event;
      [(event.window ?: NSApp.keyWindow) sendEvent:event];
      return nil;  // delivered here, so not a second time
    }];
  }
  return NULL;
}

#ifdef CMDKEYS_TEST
// post(keyCode, isDown, withCmd): a key event put into the application's own queue
static napi_value Post(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  int32_t code = 0;
  bool down = false, cmd = false;
  napi_get_value_int32(env, argv[0], &code);
  napi_get_value_bool(env, argv[1], &down);
  napi_get_value_bool(env, argv[2], &cmd);
  NSWindow *window = NSApp.keyWindow ?: NSApp.windows.firstObject;
  NSEvent *event = [NSEvent keyEventWithType:down ? NSEventTypeKeyDown : NSEventTypeKeyUp
                                    location:NSZeroPoint
                               modifierFlags:cmd ? NSEventModifierFlagCommand : 0
                                   timestamp:NSProcessInfo.processInfo.systemUptime
                                windowNumber:window.windowNumber
                                     context:nil
                                  characters:@""
                 charactersIgnoringModifiers:@""
                                   isARepeat:NO
                                     keyCode:(unsigned short)code];
  [NSApp postEvent:event atStart:NO];
  napi_value result;
  napi_get_boolean(env, NSApp.keyWindow != nil, &result);
  return result;
}
#endif

static napi_value Init(napi_env env, napi_value exports) {
  napi_value f;
  napi_create_function(env, "install", NAPI_AUTO_LENGTH, Install, NULL, &f);
  napi_set_named_property(env, exports, "install", f);
#ifdef CMDKEYS_TEST
  napi_create_function(env, "post", NAPI_AUTO_LENGTH, Post, NULL, &f);
  napi_set_named_property(env, exports, "post", f);
#endif
  return exports;
}
NAPI_MODULE(cmdkeys, Init)
