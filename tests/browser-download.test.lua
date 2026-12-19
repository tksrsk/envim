dofile("lua/function.lua")
local root = envim_tempdir()
local data = vim.base64.encode("data")
local file = root .. "/data/file.csv"
envim_write_blob(file, data, false)
envim_write_blob(file, data, true)
assert(vim.fn.readfile(file)[1] == "datadata")
local path = root .. "/preview.html"
envim_write_blob(path, data, false)
assert(vim.fn.readfile(path)[1] == "data")
assert(not pcall(envim_write_blob, path .. "/file", data, false))
