extern "C" unsigned gray(unsigned r, unsigned g, unsigned b) {
    return (77 * r + 150 * g + 29 * b + 128) >> 8;
}
