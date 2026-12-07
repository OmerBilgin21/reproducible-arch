# reproducible-arch

Personal Arch Linux dotfiles for a KDE plasma + NVIDIA setup. Includes my development tooling alongside.

## Agent memory (mem)

My coding agents (pi, Claude Code) share `mem` — a local long-term memory built from [~/projects/persistent-memory](https://github.com/OmerBilgin21/persistent-memory): one static Go binary, one SQLite store at `~/.mem/mem.db`, exposed as an MCP server. The pi side lives in `home-shared/.pi/agent/` (an `mcp.json` server entry plus `extensions/mem.ts`, which injects relevant facts on every prompt and runs a session-end learnings analyzer). The binary is machine-local build output, not stowed: build it in the persistent-memory repo and copy it to `~/.local/bin/mem`. The store is machine-local too and never enters this repo.

## Neovim Plugin Vendoring

I use Neovim as my primary editor and vendor all plugins directly in this repo under `config-shared/nvim/plugin-code/` for resilience — so my editor works even if I'm unable to connect to upstream plugin code.

I try to exclusively use plugins with MIT licence, however if you are a plugin author and would like your code removed from this repo, please open an issue or contact me and I will remove it immediately.

### Credits

All plugins remain the property of their respective authors:

- [LuaSnip](https://github.com/L3MON4D3/LuaSnip) — L3MON4D3
- [blink.cmp](https://github.com/saghen/blink.cmp) — saghen
- [conform.nvim](https://github.com/stevearc/conform.nvim) — stevearc
- [flash.nvim](https://github.com/folke/flash.nvim) — folke
- [flatten.nvim](https://github.com/willothy/flatten.nvim) — willothy
- [godoc.nvim](https://github.com/fredrikaverpil/godoc.nvim) — fredrikaverpil
- [grug-far.nvim](https://github.com/MagicDuck/grug-far.nvim) — MagicDuck
- [lazydev.nvim](https://github.com/folke/lazydev.nvim) — folke
- [mason.nvim](https://github.com/williamboman/mason.nvim) — williamboman
- [mini.pairs](https://github.com/echasnovski/mini.pairs) — echasnovski
- [neo-tree.nvim](https://github.com/nvim-neo-tree/neo-tree.nvim) — nvim-neo-tree
- [nui.nvim](https://github.com/MunifTanjim/nui.nvim) — MunifTanjim
- [nvim-lint](https://github.com/mfussenegger/nvim-lint) — mfussenegger
- [nvim-lspconfig](https://github.com/neovim/nvim-lspconfig) — neovim
- [nvim-nio](https://github.com/nvim-neotest/nvim-nio) — nvim-neotest
- [nvim-surround](https://github.com/kylechui/nvim-surround) — kylechui
- [nvim-treesitter](https://github.com/nvim-treesitter/nvim-treesitter) — nvim-treesitter
- [nvim-web-devicons](https://github.com/nvim-tree/nvim-web-devicons) — nvim-tree
- [onedarkpro.nvim](https://github.com/olimorris/onedarkpro.nvim) — olimorris
- [plenary.nvim](https://github.com/nvim-lua/plenary.nvim) — nvim-lua
- [print-debugger.nvim](https://github.com/oemer/print-debugger.nvim) — oemer (my own plugin)
- [telescope.nvim](https://github.com/nvim-telescope/telescope.nvim) — nvim-telescope
- [toggleterm.nvim](https://github.com/akinsho/toggleterm.nvim) — akinsho
- [trouble.nvim](https://github.com/folke/trouble.nvim) — folke
- [vim-dadbod](https://github.com/tpope/vim-dadbod) — tpope
- [vim-dadbod-completion](https://github.com/kristijanhusak/vim-dadbod-completion) — kristijanhusak
- [vim-dadbod-ui](https://github.com/kristijanhusak/vim-dadbod-ui) — kristijanhusak
- [vim-fugitive](https://github.com/tpope/vim-fugitive) — tpope
- [diffview.nvim](https://github.com/sindrets/diffview.nvim) - sindrets
