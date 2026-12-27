#include "series.h"

void fill_series(int *values, size_t count) {
    for (size_t i = 0; i < count; ++i)
        values[i] = 2 * (int)(i + 1);
}
