use proc_macro::TokenStream;

#[proc_macro]
pub fn increment(_: TokenStream) -> TokenStream {
    assert!(cfg!(all(target_arch = "wasm32", target_os = "wasi")));
    math::sum(&[1, 1]).to_string().parse().unwrap()
}
