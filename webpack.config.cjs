const path = require("node:path");
const webpack = require("webpack");
const Html = require("html-webpack-plugin");
const Css = require("mini-css-extract-plugin");
const Terser = require("terser-webpack-plugin");

module.exports = (_, { mode }) => ({
  entry: "./src/index.tsx",
  output: {
    path: path.resolve("dist"),
    clean: true,
    publicPath: "auto",
    filename: "[name].[contenthash:12].js",
    assetModuleFilename: "[name].[contenthash:12][ext]",
  },
  devtool: false,
  resolve: {
    extensions: [".tsx", ".ts", ".js"],
    fallback: {
      stream: require.resolve("stream-browserify"),
      buffer: require.resolve("buffer/"),
    },
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        loader: "swc-loader",
        options: {
          jsc: {
            target: "es2022",
            parser: { syntax: "typescript", tsx: true },
            transform: { react: { runtime: "automatic" } },
          },
        },
      },
      {
        test: /Cargo\.toml$/,
        type: "javascript/auto",
        loader: path.resolve(".build/strims/webpack/lib/StrimsWasmLoader.js"),
        options: { profile: "release-wasm", features: [] },
      },
      { test: /\.wasm$/, type: "asset/resource" },
      { test: /\.css$/, use: [Css.loader, "css-loader"] },
    ],
  },
  optimization: {
    minimizer: [
      new Terser({
        parallel: 2,
        terserOptions: { compress: { drop_console: true } },
      }),
    ],
  },
  plugins: [
    new webpack.ProvidePlugin({
      process: "process/browser.js",
      Buffer: ["buffer", "Buffer"],
    }),
    new webpack.DefinePlugin({
      IS_PRODUCTION: JSON.stringify(mode === "production"),
    }),
    new Css({ filename: "[name].[contenthash:12].css" }),
    new Html({
      template: "src/index.html",
      publicPath: "./",
      title: require("./src/branding.json").name,
    }),
  ],
});
