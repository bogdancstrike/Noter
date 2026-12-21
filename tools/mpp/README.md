# tools/mpp

Reads Microsoft Project `.mpp` (and the other project formats MPXJ
knows) for Noter, by converting them to MS Project XML.

```
uv sync                                # once
.venv/bin/python convert.py plan.mpp plan.xml
```

Needs Java 11+ on `PATH` (MPXJ is a Java library). Noter calls this from
native/src/rpc/wp3tools.rs; `.xml` and `.csv` plans open without it.
