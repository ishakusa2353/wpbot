/**
 * PRIME MONIR • Maya v2.2 ULTRA — Dynamic Hardware Scanner (ITEM 5)
 * Central source of truth for real container hardware: RAM limit (cgroup
 * v2 -> v1 -> os.totalmem()), effective vCPU count (cpu.max / cfs_quota)
 * and real disk capacity/free (fs.statfsSync). NOTHING here falls back to
 * a hardcoded container size — when no cgroup limit exists the host's
 * real total RAM is used. Snapshot is cached briefly (30-60s) so hot
 * paths (.ping / .alive / .dash / RAM watchdogs) never re-read sysfs.
 * 100% Backward-Compatible: detectContainerMemoryLimitMb keeps the old
 * systemOptimizer export name as a thin wrapper.
 */
'use strict';

const fs = require('fs');
const os = require('os');

const MB = 1024 * 1024;

// Cgroup paths are env-overridable (non-standard mounts, and so tests can
// point the scanner at stub files). Defaults are the standard locations.
function cgroupPath(envKey, def) {
    const v = String(process.env[envKey] || '').trim();
    return v || def;
}

function readFirstNumber(file) {
    try {
        if (!fs.existsSync(file)) return null;
        const raw = fs.readFileSync(file, 'utf8').trim();
        if (!raw || raw === 'max') return null;
        const n = Number(raw);
        if (!Number.isFinite(n) || n <= 0) return null;
        return n;
    } catch {
        return null;
    }
}

function getHostRamMb() {
    try {
        return Math.max(1, Math.round(os.totalmem() / MB));
    } catch {
        return 0;
    }
}

function getHostCpuCount() {
    try {
        return Math.max(1, os.cpus()?.length || 1);
    } catch {
        return 1;
    }
}

// RAM: /sys/fs/cgroup/memory.max (v2) -> memory.limit_in_bytes (v1) ->
// os.totalmem(). A cgroup value is trusted only inside a sane band, the
// same band the old detector used (128MB .. max(host, 64GB)).
function detectContainerRamMb() {
    const hostMb = getHostRamMb();
    const candidates = [
        { file: cgroupPath('MAYA_CGROUP_MEMORY_MAX', '/sys/fs/cgroup/memory.max'), source: 'cgroup-v2' },
        { file: cgroupPath('MAYA_CGROUP_V1_MEMORY', '/sys/fs/cgroup/memory/memory.limit_in_bytes'), source: 'cgroup-v1' }
    ];
    for (const { file, source } of candidates) {
        const bytes = readFirstNumber(file);
        if (bytes === null) continue;
        const mb = Math.round(bytes / MB);
        if (mb >= 128 && mb <= Math.max(hostMb, 65536)) {
            return { ramTotalMb: mb, source };
        }
    }
    return { ramTotalMb: hostMb, source: 'host' };
}

// vCPU: cpu.max "quota period" (v2) -> cfs_quota_us / cfs_period_us (v1) ->
// os.cpus().length. A quota of "max" / -1 means unlimited: the host CPU
// count is reported AND flagged, so callers can label it honestly.
function detectVcpu() {
    const hostCpus = getHostCpuCount();
    const cpuMaxFile = cgroupPath('MAYA_CGROUP_CPU_MAX', '/sys/fs/cgroup/cpu.max');
    try {
        if (fs.existsSync(cpuMaxFile)) {
            const raw = fs.readFileSync(cpuMaxFile, 'utf8').trim().split(/\s+/);
            const quota = raw[0];
            const period = Number(raw[1]);
            if (quota === 'max' || quota === '-1') {
                return { vcpu: hostCpus, unlimited: true, source: 'cgroup-max' };
            }
            const q = Number(quota);
            if (Number.isFinite(q) && q > 0 && Number.isFinite(period) && period > 0) {
                return { vcpu: Math.max(0.1, Math.round((q / period) * 10) / 10), unlimited: false, source: 'cgroup-v2' };
            }
        }
    } catch {}
    const quotaFile = cgroupPath('MAYA_CGROUP_V1_CPU_QUOTA', '/sys/fs/cgroup/cpu/cpu.cfs_quota_us');
    const periodFile = cgroupPath('MAYA_CGROUP_V1_CPU_PERIOD', '/sys/fs/cgroup/cpu/cpu.cfs_period_us');
    const quota = readFirstNumber(quotaFile);
    const period = readFirstNumber(periodFile);
    if (quota !== null && period !== null && period > 0) {
        return { vcpu: Math.max(0.1, Math.round((quota / period) * 10) / 10), unlimited: false, source: 'cgroup-v1' };
    }
    // v1 quota of -1 is stored as a negative number, which readFirstNumber
    // rejects; check the raw text for it explicitly.
    try {
        if (fs.existsSync(quotaFile) && String(fs.readFileSync(quotaFile, 'utf8')).trim() === '-1') {
            return { vcpu: hostCpus, unlimited: true, source: 'cgroup-max' };
        }
    } catch {}
    return { vcpu: hostCpus, unlimited: false, source: 'host' };
}

// Disk: real filesystem capacity/free for the bot's disk path.
function detectDisk() {
    const diskPath = String(process.env.MAYA_DISK_PATH || process.cwd()).trim() || process.cwd();
    try {
        if (typeof fs.statfsSync !== 'function') return { diskTotalMb: null, diskFreeMb: null, diskFreePct: null };
        const st = fs.statfsSync(diskPath);
        const total = Number(st.bsize) * Number(st.blocks);
        const free = Number(st.bsize) * Number(st.bfree);
        if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(free) || free < 0) {
            return { diskTotalMb: null, diskFreeMb: null, diskFreePct: null };
        }
        const totalMb = Math.round(total / MB);
        const freeMb = Math.round(free / MB);
        return {
            diskTotalMb: totalMb,
            diskFreeMb: freeMb,
            diskFreePct: Math.round((freeMb / Math.max(1, totalMb)) * 100)
        };
    } catch {
        return { diskTotalMb: null, diskFreeMb: null, diskFreePct: null };
    }
}

function getCacheTtlMs() {
    const v = Number(process.env.HARDWARE_CACHE_TTL_MS);
    if (!Number.isFinite(v)) return 45000;
    return Math.min(60000, Math.max(30000, v));
}

let cachedSnapshot = null;

function getHardwareSnapshot(force = false) {
    const now = Date.now();
    if (!force && cachedSnapshot && (now - cachedSnapshot.cachedAt) < getCacheTtlMs()) {
        return cachedSnapshot;
    }
    const ram = detectContainerRamMb();
    const cpu = detectVcpu();
    const disk = detectDisk();
    cachedSnapshot = {
        ramTotalMb: ram.ramTotalMb,
        ramHostMb: getHostRamMb(),
        ramSource: ram.source,
        vcpu: cpu.vcpu,
        vcpuUnlimited: cpu.unlimited,
        vcpuSource: cpu.source,
        diskTotalMb: disk.diskTotalMb,
        diskFreeMb: disk.diskFreeMb,
        diskFreePct: disk.diskFreePct,
        cachedAt: now
    };
    return cachedSnapshot;
}

function clearHardwareCache() {
    cachedSnapshot = null;
}

function detectContainerMemoryLimitMb() {
    return getHardwareSnapshot().ramTotalMb;
}

function getContainerRamMb() {
    return getHardwareSnapshot().ramTotalMb;
}

function getVcpuCount() {
    return getHardwareSnapshot().vcpu;
}

function getDiskInfo() {
    const s = getHardwareSnapshot();
    return { totalMb: s.diskTotalMb, freeMb: s.diskFreeMb, freePct: s.diskFreePct };
}

module.exports = {
    getHardwareSnapshot,
    clearHardwareCache,
    getCacheTtlMs,
    detectContainerMemoryLimitMb,
    getContainerRamMb,
    getVcpuCount,
    getDiskInfo
};
