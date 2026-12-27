use std::{env, fs, path::PathBuf};

fn main() {
    let host = env::var("HOST").unwrap();
    assert_eq!(host, env::var("TARGET").unwrap());
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let base = math::sum(&[16, 24]);
    fs::write(out.join("generated.rs"), format!("const BASE: u32 = {base};")).unwrap();
    println!("cargo::rustc-cfg=generated");
    println!("cargo::rustc-env=BUILD_HOST={host}");
}
