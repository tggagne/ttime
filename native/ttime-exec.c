#define _GNU_SOURCE
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/time.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static volatile pid_t g_child_pid = -1;

static void forward_signal(int sig) {
    if (g_child_pid > 0) {
        kill(g_child_pid, sig);
    }
}

static double timespec_diff_ms(struct timespec start, struct timespec end) {
    double sec = (double)(end.tv_sec - start.tv_sec);
    double nsec = (double)(end.tv_nsec - start.tv_nsec);
    return sec * 1000.0 + nsec / 1000000.0;
}

static double timeval_to_ms(struct timeval tv) {
    return (double)tv.tv_sec * 1000.0 + (double)tv.tv_usec / 1000.0;
}

int main(int argc, char *argv[]) {
    if (argc < 3) {
        fprintf(stderr, "Usage: ttime-exec <stats-file> <command> [args...]\n");
        return 2;
    }

    const char *stats_path = argv[1];
    char **cmd_argv = &argv[2];

    struct timespec t_start, t_end;
    clock_gettime(CLOCK_MONOTONIC, &t_start);

    pid_t pid = fork();
    if (pid < 0) {
        fprintf(stderr, "ttime: fork failed: %s\n", strerror(errno));
        return 1;
    }

    if (pid == 0) {
        execvp(cmd_argv[0], cmd_argv);
        int err = errno;
        fprintf(stderr, "ttime: %s: %s\n", cmd_argv[0], strerror(err));
        _exit(err == ENOENT ? 127 : 126);
    }

    g_child_pid = pid;

    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = forward_signal;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = 0;
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGTERM, &sa, NULL);
    sigaction(SIGHUP, &sa, NULL);

    int status = 0;
    struct rusage ru;
    memset(&ru, 0, sizeof(ru));

    pid_t w;
    do {
        w = wait4(pid, &status, 0, &ru);
    } while (w == -1 && errno == EINTR);

    clock_gettime(CLOCK_MONOTONIC, &t_end);

    if (w == -1) {
        fprintf(stderr, "ttime: wait4 failed: %s\n", strerror(errno));
        return 1;
    }

    int exit_code = 1;
    int sig_num = 0;
    if (WIFEXITED(status)) {
        exit_code = WEXITSTATUS(status);
    } else if (WIFSIGNALED(status)) {
        sig_num = WTERMSIG(status);
        exit_code = 128 + sig_num;
    }

    double real_ms = timespec_diff_ms(t_start, t_end);
    double user_ms = timeval_to_ms(ru.ru_utime);
    double sys_ms = timeval_to_ms(ru.ru_stime);

    FILE *fp = fopen(stats_path, "w");
    if (fp) {
        fprintf(fp,
                "{\"realMs\":%.3f,\"userMs\":%.3f,\"sysMs\":%.3f,\"exitCode\":%d,\"signal\":%d}\n",
                real_ms, user_ms, sys_ms, exit_code, sig_num);
        fclose(fp);
    }

    return exit_code;
}
