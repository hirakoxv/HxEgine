#include "my_application.h"

#include <flutter_linux/flutter_linux.h>
#include <cmath>
#include <cstdint>
#include <limits>
#include <string>
#ifdef GDK_WINDOWING_X11
#include <gdk/gdkx.h>
#endif
#ifdef GDK_WINDOWING_WAYLAND
#include <gdk/gdkwayland.h>
#endif

#include "flutter/generated_plugin_registrant.h"
#include "../../native/desktop_window_size.h"

struct ArrowOverlay {
  GtkWidget* window;
  GtkWidget* area;
  uint32_t* pixels;
  cairo_surface_t* surface;
  int stride;
  int width;
  int height;
  int scale;
  int offset_x;
  int offset_y;
  bool fullscreen;
  ArrowOverlay()
      : window(nullptr),
        area(nullptr),
        pixels(nullptr),
        surface(nullptr),
        stride(0),
        width(0),
        height(0),
        scale(1),
        offset_x(0),
        offset_y(0),
        fullscreen(false) {}
};

struct _MyApplication {
  GtkApplication parent_instance;
  char** dart_entrypoint_arguments;
  ArrowOverlay* arrow_overlay;
};

G_DEFINE_TYPE(MyApplication, my_application, GTK_TYPE_APPLICATION)

namespace {
constexpr int kMaxArrowSide = 8192;
constexpr int64_t kMaxArrowPixels = 8000000;

int FloorDivide(int value, int divisor) {
  const int quotient = value / divisor;
  return value < 0 && value % divisor != 0 ? quotient - 1 : quotient;
}

void ClearArrowImage(ArrowOverlay* overlay) {
  if (overlay->surface) {
    cairo_surface_destroy(overlay->surface);
    overlay->surface = nullptr;
  }
  g_free(overlay->pixels);
  overlay->pixels = nullptr;
  overlay->stride = 0;
  overlay->width = 0;
  overlay->height = 0;
}

void MakeInputTransparent(GtkWidget* window) {
  GdkWindow* native = gtk_widget_get_window(window);
  if (!native) return;
  cairo_region_t* empty = cairo_region_create();
  gdk_window_input_shape_combine_region(native, empty, 0, 0);
  cairo_region_destroy(empty);
}

gboolean ArrowOverlayDraw(GtkWidget*, cairo_t* cr, gpointer data) {
  auto* overlay = static_cast<ArrowOverlay*>(data);
  cairo_save(cr);
  cairo_set_operator(cr, CAIRO_OPERATOR_SOURCE);
  cairo_set_source_rgba(cr, 0, 0, 0, 0);
  cairo_paint(cr);
  if (overlay->surface) {
    cairo_set_operator(cr, CAIRO_OPERATOR_OVER);
    cairo_translate(cr, overlay->offset_x / static_cast<double>(overlay->scale),
                    overlay->offset_y / static_cast<double>(overlay->scale));
    cairo_scale(cr, 1.0 / overlay->scale, 1.0 / overlay->scale);
    cairo_set_source_surface(cr, overlay->surface, 0, 0);
    cairo_pattern_set_filter(cairo_get_source(cr), CAIRO_FILTER_NEAREST);
    cairo_paint(cr);
  }
  cairo_restore(cr);
  return TRUE;
}

void ArrowOverlayWindowDestroyed(GtkWidget*, gpointer data) {
  auto* overlay = static_cast<ArrowOverlay*>(data);
  overlay->window = nullptr;
  overlay->area = nullptr;
  ClearArrowImage(overlay);
}

void ArrowOverlayRealize(GtkWidget* widget, gpointer) {
  MakeInputTransparent(widget);
}

bool EnsureArrowWindow(MyApplication* self, GtkWidget* owner, std::string* error) {
  ArrowOverlay* overlay = self->arrow_overlay;
  if (overlay->window) return true;
  GdkScreen* screen = gtk_widget_get_screen(owner);
  GdkVisual* visual = gdk_screen_get_rgba_visual(screen);
  if (!visual || !gdk_screen_is_composited(screen)) {
    *error = "The desktop compositor does not support transparent overlays";
    return false;
  }
  GtkWidget* window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
  gtk_window_set_screen(GTK_WINDOW(window), screen);
  gtk_window_set_decorated(GTK_WINDOW(window), FALSE);
  gtk_window_set_resizable(GTK_WINDOW(window), FALSE);
  gtk_window_set_skip_taskbar_hint(GTK_WINDOW(window), TRUE);
  gtk_window_set_skip_pager_hint(GTK_WINDOW(window), TRUE);
  gtk_window_set_accept_focus(GTK_WINDOW(window), FALSE);
  gtk_window_set_focus_on_map(GTK_WINDOW(window), FALSE);
  gtk_window_set_keep_above(GTK_WINDOW(window), TRUE);
  gtk_window_set_type_hint(GTK_WINDOW(window), GDK_WINDOW_TYPE_HINT_NOTIFICATION);
  gtk_widget_set_can_focus(window, FALSE);
  gtk_widget_set_app_paintable(window, TRUE);
  gtk_widget_set_visual(window, visual);
  GtkWidget* area = gtk_drawing_area_new();
  g_signal_connect(area, "draw", G_CALLBACK(ArrowOverlayDraw), overlay);
  gtk_container_add(GTK_CONTAINER(window), area);
  overlay->window = window;
  overlay->area = area;
  overlay->fullscreen = false;
#ifdef GDK_WINDOWING_WAYLAND
  overlay->fullscreen = GDK_IS_WAYLAND_DISPLAY(gtk_widget_get_display(owner));
#endif
  g_signal_connect(window, "destroy", G_CALLBACK(ArrowOverlayWindowDestroyed), overlay);
  g_signal_connect(window, "realize", G_CALLBACK(ArrowOverlayRealize), overlay);
  return true;
}

void HideArrowOverlay(MyApplication* self) {
  auto* overlay = self ? self->arrow_overlay : nullptr;
  if (!overlay) return;
  if (overlay->window) gtk_widget_hide(overlay->window);
  ClearArrowImage(overlay);
}

void DestroyArrowOverlay(MyApplication* self) {
  auto* overlay = self ? self->arrow_overlay : nullptr;
  if (!overlay) return;
  self->arrow_overlay = nullptr;
  GtkWidget* window = overlay->window;
  overlay->window = nullptr;
  overlay->area = nullptr;
  if (window) gtk_widget_destroy(window);
  ClearArrowImage(overlay);
  delete overlay;
}

bool UpdateArrowOverlay(MyApplication* self, GtkWidget* owner, int x, int y,
                        int width, int height, int layer_alpha,
                        const uint8_t* source, size_t source_length,
                        std::string* error) {
  if (width <= 0 || height <= 0 || width > kMaxArrowSide || height > kMaxArrowSide ||
      static_cast<int64_t>(width) * height > kMaxArrowPixels) {
    *error = "Invalid arrow overlay dimensions";
    return false;
  }
  const size_t area = static_cast<size_t>(width) * static_cast<size_t>(height);
  if (layer_alpha < 1 || layer_alpha > 255 || !source ||
      source_length != area * 4) {
    *error = "Invalid arrow overlay bitmap";
    return false;
  }
  if (!EnsureArrowWindow(self, owner, error)) return false;
  auto* overlay = self->arrow_overlay;
  if (overlay->width != width || overlay->height != height || !overlay->surface) {
    ClearArrowImage(overlay);
    overlay->stride = cairo_format_stride_for_width(CAIRO_FORMAT_ARGB32, width);
    overlay->pixels = static_cast<uint32_t*>(
        g_try_malloc0_n(static_cast<size_t>(overlay->stride), static_cast<size_t>(height)));
    if (!overlay->pixels) {
      *error = "Cannot allocate arrow overlay bitmap";
      return false;
    }
    overlay->surface = cairo_image_surface_create_for_data(
        reinterpret_cast<unsigned char*>(overlay->pixels), CAIRO_FORMAT_ARGB32,
        width, height, overlay->stride);
    if (cairo_surface_status(overlay->surface) != CAIRO_STATUS_SUCCESS) {
      ClearArrowImage(overlay);
      *error = "Cannot create arrow overlay surface";
      return false;
    }
    overlay->width = width;
    overlay->height = height;
  }
  auto scaled = [layer_alpha](uint8_t channel) -> uint32_t {
    return (static_cast<uint32_t>(channel) * static_cast<uint32_t>(layer_alpha) + 127) / 255;
  };
  for (int row = 0; row < height; ++row) {
    auto* out = reinterpret_cast<uint32_t*>(
        reinterpret_cast<unsigned char*>(overlay->pixels) + row * overlay->stride);
    const uint8_t* in = source + static_cast<size_t>(row) * width * 4;
    for (int column = 0; column < width; ++column) {
      const uint8_t* pixel = in + column * 4;
      const uint32_t alpha = scaled(pixel[3]);
      const uint32_t red = scaled(pixel[0]);
      const uint32_t green = scaled(pixel[1]);
      const uint32_t blue = scaled(pixel[2]);
      out[column] = (alpha << 24) | (red << 16) | (green << 8) | blue;
    }
  }
  cairo_surface_mark_dirty(overlay->surface);

  GdkDisplay* display = gtk_widget_get_display(owner);
  GdkMonitor* monitor = gdk_display_get_primary_monitor(display);
  if (!monitor) monitor = gdk_display_get_monitor(display, 0);
  overlay->scale = monitor ? gdk_monitor_get_scale_factor(monitor) : 1;
  if (overlay->scale < 1) overlay->scale = 1;
  if (overlay->fullscreen) {
    overlay->offset_x = x;
    overlay->offset_y = y;
    gtk_widget_show(overlay->area);
    gtk_widget_show(overlay->window);
    gtk_window_fullscreen(GTK_WINDOW(overlay->window));
  } else {
    const int logical_x = FloorDivide(x, overlay->scale);
    const int logical_y = FloorDivide(y, overlay->scale);
    overlay->offset_x = x - logical_x * overlay->scale;
    overlay->offset_y = y - logical_y * overlay->scale;
    const int logical_width =
        (overlay->offset_x + width + overlay->scale - 1) / overlay->scale;
    const int logical_height =
        (overlay->offset_y + height + overlay->scale - 1) / overlay->scale;
    gtk_widget_set_size_request(overlay->area, logical_width, logical_height);
    gtk_widget_show(overlay->area);
    gtk_widget_show(overlay->window);
    gtk_window_resize(GTK_WINDOW(overlay->window), logical_width, logical_height);
    gtk_window_move(GTK_WINDOW(overlay->window), logical_x, logical_y);
  }
  MakeInputTransparent(overlay->window);
  gtk_window_set_keep_above(GTK_WINDOW(overlay->window), TRUE);
  gtk_widget_queue_draw(overlay->area);
  return true;
}

void HandleUpdateArrows(MyApplication* self, GtkWidget* owner, FlMethodCall* call,
                        FlMethodResponse** response) {
  FlValue* args = fl_method_call_get_args(call);
  if (!args || fl_value_get_type(args) != FL_VALUE_TYPE_MAP) {
    HideArrowOverlay(self);
    *response = FL_METHOD_RESPONSE(fl_method_error_response_new(
        "arrows", "Expected arrow overlay arguments", nullptr));
    return;
  }
  auto field = [args](const char* key) -> FlValue* {
    return fl_value_lookup_string(args, key);
  };
  FlValue* visible_value = field("visible");
  if (!visible_value || fl_value_get_type(visible_value) != FL_VALUE_TYPE_BOOL) {
    HideArrowOverlay(self);
    *response = FL_METHOD_RESPONSE(fl_method_error_response_new(
        "arrows", "Expected arrow visibility", nullptr));
    return;
  }
  if (!fl_value_get_bool(visible_value)) {
    HideArrowOverlay(self);
    *response = FL_METHOD_RESPONSE(fl_method_success_response_new(nullptr));
    return;
  }
  auto integer = [&field](const char* key, int64_t low, int64_t high,
                          int* out) -> bool {
    FlValue* value = field(key);
    if (!value || fl_value_get_type(value) != FL_VALUE_TYPE_INT) return false;
    const int64_t number = fl_value_get_int(value);
    if (number < low || number > high) return false;
    *out = static_cast<int>(number);
    return true;
  };
  int x = 0, y = 0, width = 0, height = 0, layer_alpha = 0;
  constexpr int64_t kIntMin = std::numeric_limits<int32_t>::min();
  constexpr int64_t kIntMax = std::numeric_limits<int32_t>::max();
  FlValue* pixels = field("pixels");
  if (!integer("x", kIntMin, kIntMax, &x) || !integer("y", kIntMin, kIntMax, &y) ||
      !integer("width", 1, kMaxArrowSide, &width) ||
      !integer("height", 1, kMaxArrowSide, &height) ||
      !integer("layer_alpha", 1, 255, &layer_alpha) || !pixels ||
      fl_value_get_type(pixels) != FL_VALUE_TYPE_UINT8_LIST) {
    HideArrowOverlay(self);
    *response = FL_METHOD_RESPONSE(fl_method_error_response_new(
        "arrows", "Invalid arrow overlay bitmap", nullptr));
    return;
  }
  const size_t length = fl_value_get_length(pixels);
  const uint8_t* bytes = fl_value_get_uint8_list(pixels);
  std::string error;
  if (!UpdateArrowOverlay(self, owner, x, y, width, height, layer_alpha, bytes,
                          length, &error)) {
    HideArrowOverlay(self);
    *response = FL_METHOD_RESPONSE(fl_method_error_response_new(
        "arrows", error.c_str(), nullptr));
    return;
  }
  *response = FL_METHOD_RESPONSE(fl_method_success_response_new(nullptr));
}

void MainWindowDestroyed(GtkWidget*, gpointer data) {
  DestroyArrowOverlay(MY_APPLICATION(data));
}
}  // namespace

static void desktop_method_cb(FlMethodChannel*, FlMethodCall* call, gpointer user_data) {
  g_autoptr(FlMethodResponse) response = nullptr;
  if (g_strcmp0(fl_method_call_get_name(call), "setupWindow") == 0) {
    FlValue* args = fl_method_call_get_args(call);
    FlValue* flag = args && fl_value_get_type(args) == FL_VALUE_TYPE_MAP ? fl_value_lookup_string(args, "enabled") : nullptr;
    FlValue* height = args && fl_value_get_type(args) == FL_VALUE_TYPE_MAP ? fl_value_lookup_string(args, "height") : nullptr;
    if (!flag || fl_value_get_type(flag) != FL_VALUE_TYPE_BOOL || !height || fl_value_get_type(height) != FL_VALUE_TYPE_INT ||
        fl_value_get_int(height) < 160 || fl_value_get_int(height) > 600) {
      response = FL_METHOD_RESPONSE(fl_method_error_response_new("setup", "Invalid setup dimensions", nullptr));
    } else {
      GtkWidget* window = gtk_widget_get_toplevel(GTK_WIDGET(user_data));
      const bool enabled = fl_value_get_bool(flag);
      auto* previous = static_cast<GdkRectangle*>(g_object_get_data(G_OBJECT(window), "hxegine-main-size"));
      GdkDisplay* display = gtk_widget_get_display(window);
      GdkMonitor* monitor = gdk_display_get_monitor_at_window(display, gtk_widget_get_window(window));
      GdkRectangle work{0, 0, 1920, 1080};
      if (monitor) gdk_monitor_get_workarea(monitor, &work);
      const int scale = monitor ? gdk_monitor_get_scale_factor(monitor) : 1;
      if (enabled && !previous) {
        previous = g_new0(GdkRectangle, 1);
        gtk_window_get_size(GTK_WINDOW(window), &previous->width, &previous->height);
        gtk_widget_get_size_request(window, &previous->x, &previous->y);
        g_object_set_data_full(G_OBJECT(window), "hxegine-main-size", previous, g_free);
        gtk_widget_set_size_request(window, 360, 160);
      } else if (!enabled && previous) {
        const auto wanted = fit_desktop_window({previous->width, previous->height, previous->x, previous->y},
                                               work.height * scale, scale, work.width * scale);
        gtk_widget_set_size_request(window, wanted.minimum_width, wanted.minimum_height);
        gtk_window_resize(GTK_WINDOW(window), wanted.width, wanted.height);
        g_object_set_data_full(G_OBJECT(window), "hxegine-main-size", nullptr, nullptr);
      }
      if (enabled) {
        const auto wanted = desktop_setup_size(work.height * scale, scale, work.width * scale,
                                               static_cast<int>(fl_value_get_int(height)));
        gtk_widget_set_size_request(window, wanted.minimum_width, wanted.minimum_height);
        gtk_window_resize(GTK_WINDOW(window), wanted.width, wanted.height);
      }
      const char* title = enabled ? "HxEgine Setup" : "HxEgine";
      gtk_window_set_title(GTK_WINDOW(window), title);
      GtkWidget* bar = gtk_window_get_titlebar(GTK_WINDOW(window));
      if (bar && GTK_IS_HEADER_BAR(bar)) gtk_header_bar_set_title(GTK_HEADER_BAR(bar), title);
      response = FL_METHOD_RESPONSE(fl_method_success_response_new(nullptr));
    }
  } else if (g_strcmp0(fl_method_call_get_name(call), "updateArrows") == 0) {
    auto* app = static_cast<MyApplication*>(g_object_get_data(G_OBJECT(user_data), "hxegine-app"));
    if (!app || !app->arrow_overlay) {
      response = FL_METHOD_RESPONSE(fl_method_error_response_new("arrows", "Arrow overlay unavailable", nullptr));
    } else {
      HandleUpdateArrows(app, GTK_WIDGET(user_data), call, &response);
    }
  } else if (g_strcmp0(fl_method_call_get_name(call), "returnTarget") != 0) {
    response = FL_METHOD_RESPONSE(fl_method_not_implemented_response_new());
  } else {
    g_autoptr(FlValue) value = nullptr;
#ifdef GDK_WINDOWING_X11
    GtkWidget* view = GTK_WIDGET(user_data);
    GtkWidget* window = gtk_widget_get_toplevel(view);
    GdkWindow* native = gtk_widget_get_window(window);
    FlValue* args = fl_method_call_get_args(call);
    FlValue* x = args && fl_value_get_type(args) == FL_VALUE_TYPE_MAP ? fl_value_lookup_string(args, "x") : nullptr;
    FlValue* y = args && fl_value_get_type(args) == FL_VALUE_TYPE_MAP ? fl_value_lookup_string(args, "y") : nullptr;
    if (native && GDK_IS_X11_WINDOW(native) && gtk_widget_get_mapped(window) && x && y &&
        fl_value_get_type(x) == FL_VALUE_TYPE_FLOAT && fl_value_get_type(y) == FL_VALUE_TYPE_FLOAT) {
      const double px = fl_value_get_float(x), py = fl_value_get_float(y);
      if (std::isfinite(px) && std::isfinite(py) && px >= 0 && py >= 0 &&
          px < gtk_widget_get_allocated_width(view) && py < gtk_widget_get_allocated_height(view)) {
        int wx, wy;
        if (gtk_widget_translate_coordinates(view, window, static_cast<int>(px), static_cast<int>(py), &wx, &wy)) {
          const int scale = gtk_widget_get_scale_factor(window);
          value = fl_value_new_map();
          fl_value_set_string_take(value, "window", fl_value_new_int(gdk_x11_window_get_xid(native)));
          fl_value_set_string_take(value, "x", fl_value_new_int(wx * scale));
          fl_value_set_string_take(value, "y", fl_value_new_int(wy * scale));
        }
      }
    }
#endif
    // Wayland does not supply a reliable global position for the app's own surface.
    response = FL_METHOD_RESPONSE(fl_method_success_response_new(value));
  }
  fl_method_call_respond(call, response, nullptr);
}

// Called when first Flutter frame received.
static void first_frame_cb(MyApplication* self, FlView* view) {
  gtk_widget_show(gtk_widget_get_toplevel(GTK_WIDGET(view)));
}

// Implements GApplication::activate.
static void my_application_activate(GApplication* application) {
  MyApplication* self = MY_APPLICATION(application);
  GtkWindow* window =
      GTK_WINDOW(gtk_application_window_new(GTK_APPLICATION(application)));

  // Use a header bar when running in GNOME as this is the common style used
  // by applications and is the setup most users will be using (e.g. Ubuntu
  // desktop).
  // If running on X and not using GNOME then just use a traditional title bar
  // in case the window manager does more exotic layout, e.g. tiling.
  // If running on Wayland assume the header bar will work (may need changing
  // if future cases occur).
  gboolean use_header_bar = TRUE;
#ifdef GDK_WINDOWING_X11
  GdkScreen* screen = gtk_window_get_screen(window);
  if (GDK_IS_X11_SCREEN(screen)) {
    const gchar* wm_name = gdk_x11_screen_get_window_manager_name(screen);
    if (g_strcmp0(wm_name, "GNOME Shell") != 0) {
      use_header_bar = FALSE;
    }
  }
#endif
  if (use_header_bar) {
    GtkHeaderBar* header_bar = GTK_HEADER_BAR(gtk_header_bar_new());
    gtk_widget_show(GTK_WIDGET(header_bar));
    gtk_header_bar_set_title(header_bar, "HxEgine");
    gtk_header_bar_set_show_close_button(header_bar, TRUE);
    gtk_window_set_titlebar(window, GTK_WIDGET(header_bar));
  } else {
    gtk_window_set_title(window, "HxEgine");
  }

  GdkDisplay* display = gtk_widget_get_display(GTK_WIDGET(window));
  GdkMonitor* monitor = gdk_display_get_primary_monitor(display);
  if (!monitor) monitor = gdk_display_get_monitor(display, 0);
  GdkRectangle work_area{0, 0, 1920, 1080};
  if (monitor) gdk_monitor_get_workarea(monitor, &work_area);
  const int scale = monitor ? gdk_monitor_get_scale_factor(monitor) : 1;
  const auto metrics = desktop_window_size(work_area.height * scale, scale, work_area.width * scale);
  gtk_window_set_default_size(window, metrics.width, metrics.height);
  gtk_widget_set_size_request(GTK_WIDGET(window), metrics.minimum_width, metrics.minimum_height);
  gtk_window_set_keep_above(window, TRUE);
  g_autofree gchar* executable = g_file_read_link("/proc/self/exe", nullptr);
  if (executable) {
    g_autofree gchar* directory = g_path_get_dirname(executable);
    g_autofree gchar* icon = g_build_filename(directory, "data", "hxegine.png", nullptr);
    gtk_window_set_icon_from_file(window, icon, nullptr);
  }

  g_autoptr(FlDartProject) project = fl_dart_project_new();
  fl_dart_project_set_dart_entrypoint_arguments(
      project, self->dart_entrypoint_arguments);

  FlView* view = fl_view_new(project);
  GdkRGBA background_color;
  // Background defaults to black, override it here if necessary, e.g. #00000000
  // for transparent.
  gdk_rgba_parse(&background_color, "#171011");
  fl_view_set_background_color(view, &background_color);
  gtk_widget_show(GTK_WIDGET(view));
  gtk_container_add(GTK_CONTAINER(window), GTK_WIDGET(view));

  // Show the window when Flutter renders.
  // Requires the view to be realized so we can start rendering.
  g_signal_connect_swapped(view, "first-frame", G_CALLBACK(first_frame_cb),
                           self);
  gtk_widget_realize(GTK_WIDGET(view));

  fl_register_plugins(FL_PLUGIN_REGISTRY(view));
  g_autoptr(FlStandardMethodCodec) codec = fl_standard_method_codec_new();
  g_autoptr(FlMethodChannel) channel = fl_method_channel_new(
      fl_engine_get_binary_messenger(fl_view_get_engine(view)), "hxegine/desktop", FL_METHOD_CODEC(codec));
  g_object_set_data(G_OBJECT(view), "hxegine-app", self);
  g_signal_connect(window, "destroy", G_CALLBACK(MainWindowDestroyed), self);
  fl_method_channel_set_method_call_handler(channel, desktop_method_cb, view, nullptr);

  gtk_widget_grab_focus(GTK_WIDGET(view));
}

// Implements GApplication::local_command_line.
static gboolean my_application_local_command_line(GApplication* application,
                                                  gchar*** arguments,
                                                  int* exit_status) {
  MyApplication* self = MY_APPLICATION(application);
  for (gchar** argument = *arguments + 1; *argument != nullptr; ++argument) {
    if (g_strcmp0(*argument, "--help") == 0) {
      g_print("Usage: hxegine [--help]\nLocal chessboard detection and Stockfish analysis.\n");
      *exit_status = 0;
      return TRUE;
    }
  }
  // Strip out the first argument as it is the binary name.
  self->dart_entrypoint_arguments = g_strdupv(*arguments + 1);

  g_autoptr(GError) error = nullptr;
  if (!g_application_register(application, nullptr, &error)) {
    g_warning("Failed to register: %s", error->message);
    *exit_status = 1;
    return TRUE;
  }

  g_application_activate(application);
  *exit_status = 0;

  return TRUE;
}

// Implements GApplication::startup.
static void my_application_startup(GApplication* application) {
  // MyApplication* self = MY_APPLICATION(object);

  // Perform any actions required at application startup.

  G_APPLICATION_CLASS(my_application_parent_class)->startup(application);
}

// Implements GApplication::shutdown.
static void my_application_shutdown(GApplication* application) {
  // MyApplication* self = MY_APPLICATION(object);

  // Perform any actions required at application shutdown.

  G_APPLICATION_CLASS(my_application_parent_class)->shutdown(application);
}

// Implements GObject::dispose.
static void my_application_dispose(GObject* object) {
  MyApplication* self = MY_APPLICATION(object);
  DestroyArrowOverlay(self);
  g_clear_pointer(&self->dart_entrypoint_arguments, g_strfreev);
  G_OBJECT_CLASS(my_application_parent_class)->dispose(object);
}

static void my_application_class_init(MyApplicationClass* klass) {
  G_APPLICATION_CLASS(klass)->activate = my_application_activate;
  G_APPLICATION_CLASS(klass)->local_command_line =
      my_application_local_command_line;
  G_APPLICATION_CLASS(klass)->startup = my_application_startup;
  G_APPLICATION_CLASS(klass)->shutdown = my_application_shutdown;
  G_OBJECT_CLASS(klass)->dispose = my_application_dispose;
}

static void my_application_init(MyApplication* self) {
  self->arrow_overlay = new ArrowOverlay();
}

MyApplication* my_application_new() {
  // Set the program name to the application ID, which helps various systems
  // like GTK and desktop environments map this running application to its
  // corresponding .desktop file. This ensures better integration by allowing
  // the application to be recognized beyond its binary name.
  g_set_prgname(APPLICATION_ID);

  return MY_APPLICATION(g_object_new(my_application_get_type(),
                                     "application-id", APPLICATION_ID, "flags",
                                     G_APPLICATION_NON_UNIQUE, nullptr));
}
