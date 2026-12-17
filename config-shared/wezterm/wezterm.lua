local wezterm = require("wezterm")

local config = wezterm.config_builder()

config.enable_wayland = false
config.font = wezterm.font("CaskaydiaMono Nerd Font Mono")
config.font_size = 19.0

local ok, theme_file = pcall(dofile, os.getenv("HOME") .. "/.config/themedir/current/theme/wezterm.lua")
if not ok then
  theme_file = nil
end

if theme_file ~= nil then
  config.color_scheme = theme_file["color_scheme"]
else
  local tokyo = wezterm.color.get_builtin_schemes()["Tokyo Night"]

  local function dim(c)
    return wezterm.color.parse(c):darken(0.15)
  end

  tokyo.foreground = dim(tokyo.foreground)
  for i, c in ipairs(tokyo.ansi) do
    tokyo.ansi[i] = dim(c)
  end
  for i, c in ipairs(tokyo.brights) do
    tokyo.brights[i] = dim(c)
  end

  config.color_schemes = { ["Tokyo Night Soft"] = tokyo }
  config.color_scheme = "Tokyo Night Soft"
end

config.enable_tab_bar = false
config.window_decorations = "RESIZE"
config.front_end = "OpenGL"
config.window_background_opacity = 0.97
config.hide_mouse_cursor_when_typing = true
config.window_close_confirmation = "NeverPrompt"
config.send_composed_key_when_right_alt_is_pressed = false
config.send_composed_key_when_left_alt_is_pressed = false

-- Lets apps (pi, etc.) distinguish shift+enter (\x1b[13;2u) from plain enter.
config.enable_kitty_keyboard = true

config.keys = {
  -- Alt+Enter queues a follow-up in pi; send the extended-keys encoding.
  { key = "Enter", mods = "ALT", action = wezterm.action({ SendString = "\x1b[13;3u" }) },
}

return config
