return {
  {
    "akinsho/toggleterm.nvim",
    version = "*",
    config = function()
      local tt = require("toggleterm")
      local term = require("toggleterm.terminal")
      local Terminal = require("toggleterm.terminal").Terminal
      local tuicr = require("custom.tuicr")

      local base_setup = {
        size = function(term_opts)
          if term_opts.direction == "horizontal" then
            return 15
          elseif term_opts.direction == "vertical" then
            return vim.o.columns * 0.3
          else
            return 20
          end
        end,
        direction = "float",
        float_opts = {
          border = "single",
          title_pos = "center",
        },
        title_pos = "center",
        scroll_on_output = false,
        shade_terminals = false,
        auto_scroll = false,
      }

      local right_side_offcanvas_terminal_setup = {
        direction = "vertical",
        hidden = true,
        size = function()
          return math.floor(vim.o.columns * 0.5)
        end,
        title = "AI Assistant",
        scroll_on_output = false,
        shade_terminals = false,
      }

      -- --offline skips pi's startup update checks. toggleterm spawns through a
      -- non-interactive shell, so the pi() wrapper in .zsh_aliases never applies here.
      local claude_cmd = is_home() and "pi --offline" or "claude"

      local claude_setup = vim.tbl_extend("force", {}, right_side_offcanvas_terminal_setup, {
        cmd = claude_cmd,
        title = "Claude",
        id = 999,
      })

      local claude_tab_setup = vim.tbl_extend("force", {}, claude_setup, {
        direction = "tab",
        title = "Claude (tab)",
        id = 996,
      })

      local free_offcanvas_setup = vim.tbl_extend("force", {}, right_side_offcanvas_terminal_setup, {
        title = "Free brother",
        id = 994,
      })

      local offcanvas_setups = { claude_setup, claude_tab_setup, free_offcanvas_setup }

      local function is_offcanvas_focused()
        local focused_id = term.get_focused_id()
        for _, s in ipairs(offcanvas_setups) do
          if focused_id == s.id then
            return true
          end
        end
        return false
      end

      local lazygit_setup = vim.tbl_deep_extend("force", {
        id = 998,
        cmd = "lazygit",
        hidden = true,
        title = "LazyGit",
      }, base_setup)

      local default_setup = vim.tbl_deep_extend("force", {
        id = 997,
        hidden = true,
        title = "Terminal",
      }, base_setup)

      -- these are in a function because I need it to be executed
      -- on the runtime not at the startup to get the correct current filename
      local function get_test_setup()
        local current_file = vim.fn.expand("%:t")
        local test_command = "npx jest -- " .. current_file
        local test_setup = vim.tbl_deep_extend("force", {
          cmd = test_command,
          close_on_exit = false,
          title = "Test",
        }, base_setup)

        return test_setup
      end

      tt.setup(vim.tbl_extend("force", base_setup, {
        shade_filetypes = {},
        shading_factor = 0,
      }))

      local lazygit = Terminal:new(lazygit_setup)
      local default = Terminal:new(default_setup)
      local claude = Terminal:new(claude_setup)
      local claude_tab = Terminal:new(claude_tab_setup)
      local free_offcanvas = Terminal:new(free_offcanvas_setup)

      vim.keymap.set("n", "<leader>tt", function()
        local test_terminal = Terminal:new(get_test_setup())
        test_terminal:toggle()
      end)

      vim.keymap.set("t", "<C-g>", function()
        if is_offcanvas_focused() then
          -- do nothing
          return
        end
      end)

      vim.keymap.set({ "t" }, "<C-p>", function()
        local current_win = vim.api.nvim_get_current_win()
        vim.cmd("wincmd p")
        local filename = vim.fn.expand("%:t")
        vim.api.nvim_set_current_win(current_win)
        if filename ~= "" then
          vim.api.nvim_paste(filename, true, -1)
        end
      end, { noremap = true, silent = true })

      vim.keymap.set({ "n", "t", "v", "x", "i" }, "<C-t>", function()
        tt.send_lines_to_terminal("visual_selection", false, { args = claude.id })
      end, { noremap = true, silent = true })

      vim.keymap.set("t", "<C-n>", [[<C-\><C-n>]])
      vim.keymap.set({ "i", "n", "t" }, "<S-tab>", function()
        if is_offcanvas_focused() then
          vim.api.nvim_feedkeys(vim.api.nvim_replace_termcodes("<S-tab>", true, false, true), "n", false)
          return
        end
        default:toggle()
      end, { desc = "toggle floating term" })

      vim.keymap.set("n", "<leader>gg", function()
        lazygit:toggle()
      end)

      local mdt, mdt_path

      vim.keymap.set("n", "<leader>sm", function()
        local path = vim.bo.filetype == "markdown" and vim.fn.expand("%:p") or mdt_path
        if not path then
          return
        end
        local was_showing_path = mdt and mdt:is_open() and path == mdt_path
        if mdt then
          mdt:shutdown()
          mdt = nil
        end
        if was_showing_path then
          return
        end
        mdt_path = path
        mdt = Terminal:new({
          cmd = "while mdt " .. vim.fn.shellescape(path) .. "; do :; done",
          direction = "vertical",
          hidden = true,
          title = "md-tui",
          on_open = function()
            vim.schedule(function()
              vim.cmd("wincmd p")
              vim.cmd("stopinsert")
            end)
          end,
        })
        mdt:open(math.floor(vim.o.columns * 0.5))
      end, { desc = "preview markdown with md-tui" })

      vim.api.nvim_create_autocmd("BufWritePost", {
        callback = function(args)
          if mdt and mdt:is_open() and vim.api.nvim_buf_get_name(args.buf) == mdt_path then
            vim.fn.chansend(mdt.job_id, "q")
          end
        end,
      })

      vim.keymap.set("n", "<leader>crs", function()
        tuicr.open()
      end, { desc = "Review with tuicr and claude" })

      vim.keymap.set({ "n", "t" }, "<C-Space>", function()
        if tuicr.in_tab() then
          tuicr.toggle_claude()
          return
        end
        claude:toggle(math.floor(vim.o.columns * 0.5))
      end)

      vim.keymap.set({ "n", "t" }, "<C-b>", function()
        claude_tab:toggle()
      end, { desc = "toggle claude in a tab" })

      vim.keymap.set({ "n", "t" }, "<C-a>", function()
        free_offcanvas:toggle(math.floor(vim.o.columns * 0.5))
      end)
    end,
  },
}
