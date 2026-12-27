#include <cstdint>
#include <cstdio>
#include <numeric>
#include <string>
#include <vector>
int main(int argc, char**) {
    std::vector<std::uint64_t> items{11, 17, 13, static_cast<unsigned>(argc)};
    const auto total = std::accumulate(items.begin(), items.end(), std::uint64_t{0});
    std::string label = std::string(18, '+') + " " + std::to_string(total);
    std::puts(label.c_str());
    return total == 42 ? 0 : 1;
}
