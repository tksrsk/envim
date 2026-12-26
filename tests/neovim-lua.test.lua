local events, replies = {}, {}

for _, name in ipairs({ "function", "acp", "mcp" }) do dofile("lua/" .. name .. ".lua") end

-- The functions Envim and the user's own configuration call, with their arguments.
local expected = {
  envim_acp_add_file = "file",
  envim_acp_binary_support = "",
  envim_acp_read_text_file = "path,line,limit",
  envim_acp_send = "message",
  envim_acp_start = "agent",
  envim_acp_stop = "",
  envim_acp_terminal_start = "terminalId,command,opts",
  envim_acp_write_text_file = "path,content",
  envim_connect = "sync,args",
  envim_follow_file = "src",
  envim_mcp_tunnel_close = "connection_id",
  envim_mcp_tunnel_start = "",
  envim_mcp_tunnel_write = "connection_id,data",
  envim_open_file = "src",
  envim_read_blob = "path",
  envim_tempdir = "",
  envim_write_blob = "path,data,append",
}
local found = {}
for name, value in pairs(_G) do
  if type(name) == "string" and name:match("^envim_") and type(value) == "function" then
    local params = {}
    for i = 1, debug.getinfo(value, "u").nparams do params[i] = debug.getlocal(value, i) end
    found[name] = table.concat(params, ",")
  end
end
assert(vim.deep_equal(found, expected), vim.inspect(found))

-- envim_connect sends to the channel Envim stored, and waits only when asked to.
local called = {}
local real_call = vim.api.nvim_call_function
vim.api.nvim_call_function = function(name, args) called[#called + 1] = { name, args } return "answer" end
vim.g.envim_id = 7
assert(envim_connect(0, { "envim_openurl", "x" }) == "answer")
envim_connect(1, { "envim_clipboard" })
vim.api.nvim_call_function = real_call
assert(vim.deep_equal(called, { { "rpcnotify", { 7, "envim_openurl", "x" } }, { "rpcrequest", { 7, "envim_clipboard" } } }), vim.inspect(called))

_G.envim_connect = function(sync, args)
  events[#events + 1] = args
  return sync > 0 and replies[args[1]] or nil
end
local function take()
  vim.wait(20, function() return false end)
  local taken = events
  events = {}
  return taken
end
local function wait_for(name)
  local match
  assert(vim.wait(5000, function()
    for _, event in ipairs(events) do if event[1] == name then match = event end end
    return match ~= nil
  end, 10), name)
  return match
end

-- autocmd.lua
dofile("lua/autocmd.lua")
vim.o.background = vim.o.background == "dark" and "light" or "dark"
assert(vim.deep_equal(take(), { { "envim_setbackground", vim.o.background } }))
vim.cmd.edit(vim.fn.fnameescape(vim.fn.getcwd() .. "/assets/envim-icon.png"))
assert(vim.deep_equal(take(), { { "envim_openurl", "file://" .. vim.fn.getcwd() .. "/assets/envim-icon.png" } }))
vim.cmd.edit("README.md")
assert(#take() == 0)
vim.api.nvim_exec_autocmds("UILeave", {})
assert(not pcall(vim.api.nvim_get_autocmds, { group = "envim" }))

-- clipboard.lua
dofile("lua/clipboard.lua")
vim.fn.setreg("+", { "one", "two" }, "V")
local copied = take()
assert(vim.deep_equal(copied, { { "envim_clipboard", { "one", "two", "" }, "V" } }), vim.inspect(copied))
replies.envim_clipboard = { { "from", "envim" }, "V" }
assert(vim.deep_equal(vim.fn.getreg("*", 1, true), { "from", "envim" }))
take()

-- mcp.lua
local port = envim_mcp_tunnel_start()
assert(port > 0 and envim_mcp_tunnel_start() == port)
local uv = vim.uv or vim.loop
local client, received, closed = uv.new_tcp(), "", false
client:connect("127.0.0.1", port, function(err)
  assert(not err, err)
  client:read_start(function(_, data) if data then received = received .. data else closed = true end end)
  client:write("ping")
end)
local id = wait_for("envim_mcp_open")[2]
assert(vim.deep_equal(wait_for("envim_mcp_data"), { "envim_mcp_data", id, vim.base64.encode("ping") }))
envim_mcp_tunnel_write(id, vim.base64.encode("pong"))
envim_mcp_tunnel_write("unknown", vim.base64.encode("lost"))
assert(vim.wait(5000, function() return received == "pong" end, 10))
envim_mcp_tunnel_close(id)
envim_mcp_tunnel_close(id)
assert(vim.wait(5000, function() return closed end, 10))
client:close()
events = {}
local second = uv.new_tcp()
second:connect("127.0.0.1", port, function() second:close() end)
local next_id = wait_for("envim_mcp_open")[2]
assert(next_id ~= id and wait_for("envim_mcp_close")[2] == next_id)
