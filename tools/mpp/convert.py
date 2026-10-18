"""Converts a project file to MS Project XML (MSPDI) with MPXJ.

    python convert.py IN OUT.xml

Reads anything MPXJ's UniversalProjectReader recognises: .mpp, .mpt,
.mpx, Primavera .xer/.pmxml, Asta .pp, ProjectLibre .pod, GanttProject
.gan, Planner, Phoenix and more. Writes MSPDI, the XML Microsoft Project
itself saves, which Noter reads natively.

Exit codes: 0 written, 2 not a project file MPXJ knows, 3 no Java,
1 anything else. The message for a person goes to stderr, last line.
"""

import sys


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: convert.py IN OUT.xml", file=sys.stderr)
        return 1
    source, target = sys.argv[1], sys.argv[2]

    try:
        import jpype
        import mpxj  # noqa: F401  (puts MPXJ's jars on the class path)
    except ImportError as error:
        print(f"MPXJ is not installed ({error}). Run `uv sync` in tools/mpp.", file=sys.stderr)
        return 1

    try:
        jpype.startJVM()
    except Exception as error:  # JVMNotFoundException and friends
        print(f"Java was not found, and MPXJ needs it to read project files. Install a JDK or JRE 11+ ({error}).", file=sys.stderr)
        return 3

    try:
        from org.mpxj.reader import UniversalProjectReader
        from org.mpxj.writer import FileFormat, UniversalProjectWriter
    except Exception:
        # MPXJ before 13 lived under net.sf.mpxj.
        from net.sf.mpxj.reader import UniversalProjectReader
        from net.sf.mpxj.writer import FileFormat, UniversalProjectWriter

    try:
        project = UniversalProjectReader().read(source)
    except Exception as error:
        print(f"MPXJ could not read this file: {error}", file=sys.stderr)
        return 2
    if project is None:
        print("This is not a project file MPXJ recognises.", file=sys.stderr)
        return 2

    try:
        UniversalProjectWriter(FileFormat.MSPDI).write(project, target)
    except Exception as error:
        print(f"Could not write the converted plan: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
