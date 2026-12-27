## Host RegExp vs NFA on the same input

| family | n | host RegExp ms | NFA ms | host result | NFA result |
|---|---:|---:|---:|---|---|
| `(a+)+b` | 10 | 0.12 | 0.16 | false | false |
| `(a+)+b` | 14 | 0.12 | 0.07 | false | false |
| `(a+)+b` | 18 | 1.10 | 0.07 | false | false |
| `(a+)+b` | 22 | 17.00 | 0.08 | false | false |
| `(a|a)*b` | 10 | 0.06 | 0.02 | false | false |
| `(a|a)*b` | 14 | 0.09 | 0.02 | false | false |
| `(a|a)*b` | 18 | 1.06 | 0.03 | false | false |
| `(a|a)*b` | 22 | 14.56 | 0.61 | false | false |
| `.*x` | 10 | 0.02 | 0.03 | false | false |
| `.*x` | 14 | 0.03 | 0.01 | false | false |
| `.*x` | 18 | 1.1e-3 | 0.01 | false | false |
| `.*x` | 22 | 5.4e-4 | 0.03 | false | false |

## NFA scaling on the same catastrophic inputs (host RegExp does not finish these)

| family | n | NFA ms | NFA result |
|---|---:|---:|---|
| `(a+)+b` | 100 | 0.12 | false |
| `(a+)+b` | 1000 | 1.21 | false |
| `(a+)+b` | 4000 | 3.03 | false |
| `(a|a)*b` | 100 | 0.05 | false |
| `(a|a)*b` | 1000 | 0.47 | false |
| `(a|a)*b` | 4000 | 1.86 | false |
| `.*x` | 100 | 0.02 | false |
| `.*x` | 1000 | 0.24 | false |
| `.*x` | 4000 | 1.02 | false |
