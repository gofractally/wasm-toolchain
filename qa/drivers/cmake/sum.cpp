extern unsigned add(unsigned, unsigned);
extern "C" unsigned sum(unsigned a, unsigned b) { return add(a,b); }
