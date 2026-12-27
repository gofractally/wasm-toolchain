#[cfg(not(generated))]
compile_error!("The build script must run before compiling the application.");

include!(concat!(env!("OUT_DIR"), "/generated.rs"));

fn main() {
    let values = vec![BASE, make::increment!()];
    assert_eq!(env!("BUILD_HOST"), "wasm32-wasip1");
    println!("{}", math::sum(&values));
}
