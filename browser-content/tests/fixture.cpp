#include <cstdio>

int main(int argc, char** argv) {
    if (argc != 2)
        return 0;
    auto* input = std::fopen(argv[1], "rb");
    return input == nullptr || std::fclose(input) != 0;
}
