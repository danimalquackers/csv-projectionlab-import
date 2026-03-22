{
  pkgs ? import <nixpkgs> { },
}:
with pkgs;

mkShell {
  buildInputs = [
    # Nix LSP
    nil

    nodejs_22

    csvtool
  ];
}
