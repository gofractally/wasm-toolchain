#include "series.h"
#include <cstdio>
#include <numeric>
#include <string>
#include <vector>

int main() {
    std::vector<int> values(6);
    fill_series(values.data(), values.size());
    const int sum = std::accumulate(values.begin(), values.end(), 0);
    const auto message = "C++20 · " + std::to_string(values.size()) +
                         " samples · sum " + std::to_string(sum);
    std::puts(message.c_str());
}
