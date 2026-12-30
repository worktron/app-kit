import Foundation

/// Running another program from the app (a status command, a script) with a time limit, off the main thread. The
/// program runs in a process group of its own, and at the limit the whole group is asked to stop and, a moment later,
/// made to, whatever is left of it, so a script's own children end with it rather than keep its output open and the app
/// waiting. A service the script started in a group of its own is out of reach, and the app is answered without it. The
/// program inherits nothing of the app's but the three it is given: input from /dev/null, its output and its error
/// output, which are read at once so a full pipe never stalls it.
public enum Program {
    public struct Outcome: Equatable, Sendable {
        /// Its exit status, or nil when a signal ended it.
        public var exitCode: Int32?
        /// The signal that ended it, or nil when it exited.
        public var signal: Int32?
        public var output: Data
        public var errorOutput: Data
        /// Whether it was still running at the limit and was stopped.
        public var timedOut: Bool

        public var outputText: String { String(decoding: output, as: UTF8.self) }
        public var errorText: String { String(decoding: errorOutput, as: UTF8.self) }
    }

    public enum Problem: Error, Equatable {
        /// macOS refused to start it, with the reason in words (no such file, not executable).
        case couldNotStart(String, String)
    }

    /// Runs `executable`, an absolute path, and waits for it, at most `limit` seconds before stopping it: SIGTERM to
    /// its group, then SIGKILL `grace` seconds later. `environment` replaces the app's own when given; an app started
    /// from Finder has launchd's short PATH, which `searchPath(adding:)` lengthens. Call it off the main thread.
    public static func run(_ executable: String, arguments: [String] = [], directory: URL? = nil, environment: [String: String]? = nil,
                           limit: TimeInterval, grace: TimeInterval = 1, later: any Later = QueueLater(.global())) throws -> Outcome {
        var pipes: [[Int32]] = []
        for _ in 0..<3 {
            var ends: [Int32] = [-1, -1]
            guard pipe(&ends) == 0 else {
                let reason = String(cString: strerror(errno))
                pipes.joined().forEach { close($0) }
                throw Problem.couldNotStart(executable, reason)
            }
            pipes.append(ends)
        }
        // Its two outputs, and the app's own word that the limit has made the group stop.
        let (output, errors, stopped) = (pipes[0], pipes[1], pipes[2])
        defer { [output[0], errors[0], stopped[0], stopped[1]].forEach { close($0) } }
        // Marked so no program the app starts some other way inherits them.
        for fd in pipes.joined() { _ = fcntl(fd, F_SETFD, FD_CLOEXEC) }

        var actions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&actions)
        defer { posix_spawn_file_actions_destroy(&actions) }
        posix_spawn_file_actions_addopen(&actions, 0, "/dev/null", O_RDONLY, 0)
        posix_spawn_file_actions_adddup2(&actions, output[1], 1)
        posix_spawn_file_actions_adddup2(&actions, errors[1], 2)
        if let directory {
            if #available(macOS 26, *) {
                posix_spawn_file_actions_addchdir(&actions, directory.path)
            } else {
                posix_spawn_file_actions_addchdir_np(&actions, directory.path)
            }
        }

        var attributes: posix_spawnattr_t?
        posix_spawnattr_init(&attributes)
        defer { posix_spawnattr_destroy(&attributes) }
        // Its own group, which the limit stops whole; only the three descriptors above, so it never holds another
        // run's pipe open; and every signal at its default, whatever the app ignores.
        posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK))
        posix_spawnattr_setpgroup(&attributes, 0)
        var all = sigset_t()
        sigfillset(&all)
        posix_spawnattr_setsigdefault(&attributes, &all)
        var none = sigset_t()
        sigemptyset(&none)
        posix_spawnattr_setsigmask(&attributes, &none)

        let argv = ([executable] + arguments).map { strdup($0) } + [nil]
        let envp = (environment ?? ProcessInfo.processInfo.environment).map { strdup("\($0.key)=\($0.value)") } + [nil]
        defer { (argv + envp).forEach { free($0) } }

        var pid: pid_t = 0
        let started = posix_spawn(&pid, executable, &actions, &attributes, argv, envp)
        close(output[1])
        close(errors[1])
        guard started == 0 else {
            throw Problem.couldNotStart(executable, String(cString: strerror(started)))
        }

        let run = Running()
        let group = pid
        later.after(limit) {
            guard run.whileRunning(marking: .asked, { kill(-group, SIGTERM) }) else { return }
            later.after(grace) {
                run.whileRunning(marking: .made) {
                    kill(-group, SIGKILL)
                    _ = write(stopped[1], [1], 1)
                }
            }
        }

        let read = readAll([output[0], errors[0]], until: stopped[0])
        // Waits for it to end without reaping it, so its pid, and with it the group's, stays this run's until the
        // timer can no longer act; then reaps it.
        var ended = siginfo_t()
        while waitid(P_PID, id_t(pid), &ended, WEXITED | WNOWAIT) == -1 && errno == EINTR {}
        // Asked to stop, it can end before a child of its that ignores the request: that child is still made to stop.
        while !run.finish(unlessLeft: { isRunning(group: group) }) {
            var made = pollfd(fd: stopped[0], events: Int16(POLLIN), revents: 0)
            poll(&made, 1, 10)
        }
        var status: Int32 = 0
        while waitpid(pid, &status, 0) == -1 && errno == EINTR {}
        let exited = status & 0x7f == 0
        return Outcome(exitCode: exited ? (status >> 8) & 0xff : nil, signal: exited ? nil : status & 0x7f,
                       output: read[0], errorOutput: read[1], timedOut: run.timedOut)
    }

    /// The same, awaited: it runs on a global queue.
    public static func run(_ executable: String, arguments: [String] = [], directory: URL? = nil, environment: [String: String]? = nil,
                           limit: TimeInterval, grace: TimeInterval = 1, later: any Later = QueueLater(.global())) async throws -> Outcome {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.global().async {
                continuation.resume(with: Result {
                    try run(executable, arguments: arguments, directory: directory, environment: environment, limit: limit, grace: grace, later: later)
                })
            }
        }
    }

    /// `path` with `folders` in front, each once: for a program the app finds by name, such as bun.
    public static func searchPath(adding folders: [String], to path: String? = ProcessInfo.processInfo.environment["PATH"]) -> String {
        var seen = Set<String>()
        return (folders + (path ?? "").split(separator: ":").map(String.init))
            .filter { !$0.isEmpty && seen.insert($0).inserted }
            .joined(separator: ":")
    }

    /// Where the owner's tools live that launchd's PATH lacks: bun's folder, then Homebrew's on Apple silicon and Intel.
    public static func toolFolders(home: String = NSHomeDirectory()) -> [String] {
        [home + "/.bun/bin", "/opt/homebrew/bin", "/usr/local/bin"]
    }

    /// What each of `fds` holds to its end, read as it comes, or once `stop` can be read, what has been written so far: a
    /// program the limit cannot reach, as a service the script started in a group of its own, can hold them open for good.
    private static func readAll(_ fds: [Int32], until stop: Int32) -> [Data] {
        var data = fds.map { _ in Data() }
        // As much as a pipe holds, so one read takes everything waiting in it.
        var buffer = [UInt8](repeating: 0, count: 65536)
        var watched = (fds + [stop]).map { pollfd(fd: $0, events: Int16(POLLIN), revents: 0) }
        while watched.dropLast().contains(where: { $0.fd >= 0 }) {
            guard poll(&watched, nfds_t(watched.count), -1) > 0 else {
                if errno == EINTR { continue }
                break
            }
            for index in fds.indices where watched[index].fd >= 0 && watched[index].revents != 0 {
                let count = buffer.withUnsafeMutableBytes { Darwin.read(fds[index], $0.baseAddress, $0.count) }
                if count > 0 {
                    data[index].append(contentsOf: buffer[0..<count])
                } else if count == 0 || errno != EINTR {
                    // Ended: poll passes over a descriptor below zero.
                    watched[index].fd = -1
                }
            }
            if watched[fds.count].revents != 0 { break }
        }
        return data
    }

    /// Whether a program of `group` is still running: one ending, or ended and waiting to be reaped, is not. True when
    /// macOS will not say, so what may be left is still made to stop.
    private static func isRunning(group: pid_t) -> Bool {
        var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PGRP, group]
        var size = 0
        guard sysctl(&name, 4, nil, &size, nil, 0) == 0 else { return true }
        // Room for a few more than it counted, which a program started since would take.
        var programs = [kinfo_proc](repeating: kinfo_proc(), count: size / MemoryLayout<kinfo_proc>.stride + 8)
        size = programs.count * MemoryLayout<kinfo_proc>.stride
        guard sysctl(&name, 4, &programs, &size, nil, 0) == 0 else { return true }
        return programs.prefix(size / MemoryLayout<kinfo_proc>.stride).contains {
            Int32($0.kp_proc.p_stat) != SZOMB && $0.kp_proc.p_flag & P_WEXIT == 0
        }
    }

    /// Whether the run has ended, and how far the limit has gone, shared with the timer.
    private final class Running: @unchecked Sendable {
        /// The limit's two steps: the group asked to stop, then made to.
        enum Step { case asked, made }

        private let lock = NSLock()
        private var finished = false
        private var step: Step?

        /// Whether the limit was reached before the run ended.
        var timedOut: Bool { lock.withLock { step != nil } }

        /// Runs `act` (a signal to the group) only while the run has not ended, under the lock `finish` takes, so the
        /// group's id is still this run's when it acts, and marks the limit's `step` taken. False when it had ended.
        @discardableResult
        func whileRunning(marking step: Step, _ act: () -> Void) -> Bool {
            lock.withLock {
                guard !finished else { return false }
                self.step = step
                act()
                return true
            }
        }

        /// Marks the run ended, unless the limit has asked its group to stop and not yet made it, and some of it is
        /// `left`. False when it is not ended yet.
        func finish(unlessLeft left: () -> Bool) -> Bool {
            lock.withLock {
                if step == .asked, left() { return false }
                finished = true
                return true
            }
        }
    }
}
