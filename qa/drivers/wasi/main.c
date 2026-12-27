#include <stdio.h>
#include <stdint.h>
#include <inttypes.h>
int main(int argc, char **argv) {
    (void)argv;
    volatile unsigned __int128 n = ((unsigned __int128)42 << 64);
    volatile unsigned __int128 d = ((unsigned __int128)(unsigned)argc << 64);
    uint64_t result = (uint64_t)(n / d);
    printf("WASI C17 %" PRIu64 "\n", result);
    return result == 42 ? 0 : 1;
}
