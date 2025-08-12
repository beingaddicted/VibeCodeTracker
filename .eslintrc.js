module.exports = {
  parser: '@typescript-eslint/parser',
  plugins: [
    '@typescript-eslint'
  ],
  parserOptions: {
    ecmaVersion: 2020,
    sourceType: 'module'
  },
  env: {
    node: true,
    es6: true
  },
  rules: {
    // Basic rules that work without extends
    'no-unused-vars': 'off', // Let TypeScript handle this
    'no-console': 'off'
  }
};
