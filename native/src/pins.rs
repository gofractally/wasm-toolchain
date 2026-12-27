// Pinned to the inputs.json inventories of v0.1.0-rc.1. Never take tool
// identities from the source tree being compiled.
pub struct Input {
    pub file: &'static str,
    pub size: u64,
    pub digest: &'static str,
}

pub const CLANG: Input = Input {
    file: "cpp/tools/clang.wasm",
    size: 45315603,
    digest: "0cda841425f6881dadd5ec6fa08b78b2723ada24899959601f4a2819ddcfdf2f",
};
pub const WASM_LD: Input = Input {
    file: "cpp/tools/wasm-ld.wasm",
    size: 25084028,
    digest: "259aace4f92e118c9d274b933500f6b35bc7e5a23433bde0eccdfa564060b7c4",
};
pub const RUSTC: Input = Input {
    file: "rust/tools/rustc.wasm",
    size: 65944016,
    digest: "ab4c142bd7c0e26d8de8b88d4244e297f0791cc6003599dc134acb6ba6752131",
};
pub const SYSROOT: &[Input] = &[
    Input {
        file: "rust/tools/libcompiler_builtins-ae01d8d185266c88.rlib",
        size: 1213450,
        digest: "98c0b98b1e9d26fcf21789ac8a06e7ff0dd41c18ed0a2119b8106a9777e4c114",
    },
    Input {
        file: "rust/tools/libcompiler_builtins-ae01d8d185266c88.rmeta",
        size: 2071216,
        digest: "b909ef8643dd38cb64ae50a533d58869fb68d47e4e6d559e78cf2fec9e2b4143",
    },
    Input {
        file: "rust/tools/libcore-a7a7d50c9ff2a514.rlib",
        size: 1014436,
        digest: "e9c88e887436a44118c2eceba0ecbba2473fdf615eb832da1e83ee3d1ebe0a86",
    },
    Input {
        file: "rust/tools/libcore-a7a7d50c9ff2a514.rmeta",
        size: 45887642,
        digest: "55903bfaddac2698eaf71672f1f173a45cb96be1ef3413282d4a89b668f59e6b",
    },
];
pub const WASM_OPT: Input = Input {
    file: "optimizer/tools/wasm-opt.wasm",
    size: 8833128,
    digest: "6bd192a8a2f93885a60a82160c16c7762a3b0b86a86682074c8339bcb74a8099",
};
pub const WASM_AS: Input = Input {
    file: "binutils/tools/wasm-as.wasm",
    size: 7992550,
    digest: "b60b61c2333d111b5f934748254272568c063fa02aa182e7055afbe435f88e04",
};
pub const LLVM_AR: Input = Input {
    file: "binutils/tools/llvm-ar.wasm",
    size: 3389929,
    digest: "606fdf6cc45c1b3afaed5c0582cb045a27932f86d1d34ae30c9d3d33f62edde0",
};
