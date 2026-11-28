--!nocheck
-- servside bootstrap — put in ServerScriptService as a Script. Server-only.

local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")

local BASE = "https://your-app.onrender.com"
local KEY = "bs_live_replace_me"
local POLL = 1.5

if not RunService:IsServer() then return end

local headers = { ["Content-Type"] = "application/json", Authorization = "Bearer " .. KEY }

local function post(path, body)
local ok, res = pcall(function()
return HttpService:RequestAsync({
Url = BASE .. path,
Method = "POST",
Headers = headers,
Body = HttpService:JSONEncode(body),
})
end)
if ok then return res end
end

local function runJob(job)
local env = setmetatable({
print = function(...)
local parts = {}
for i = 1, select("#", ...) do parts[i] = tostring((select(i, ...))) end
local line = table.concat(parts, " ")
post("/bootstrap/logs", { jobId = job.jobId, text = line })
end,
warn = function(...) print("warn:", ...) end,
}, { __index = function(_, k) return getfenv()[k] end })

local chunk, err = loadstring(job.script)
if not chunk then
post("/bootstrap/logs", { jobId = job.jobId, text = "compile error: " .. tostring(err), error = true, done = true })
return
end

setfenv(chunk, env)
local ok, runtime = pcall(chunk)
if not ok then
post("/bootstrap/logs", { jobId = job.jobId, text = "runtime error: " .. tostring(runtime), error = true, done = true })
return
end

post("/bootstrap/logs", { jobId = job.jobId, done = true, text = "" })
end

task.spawn(function()
while task.wait(POLL) do
local ok, res = pcall(function()
return HttpService:RequestAsync({ Url = BASE .. "/bootstrap/poll", Method = "POST", Headers = headers, Body = "{}" })
end)
if ok and res and res.StatusCode == 200 and res.Body ~= "" then
local ok2, job = pcall(function() return HttpService:JSONDecode(res.Body) end)
if ok2 and job and job.script then
task.spawn(runJob, job)
end
end
end
end)

print("[servside] bootstrap online")