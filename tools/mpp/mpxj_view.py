"""Prints what MPXJ reads from a project file, as JSON: a second opinion.

    python mpxj_view.py FILE

Used by Noter's tests to check that the MS Project XML it writes is read
the way Project-compatible software reads it: tasks with their dates,
durations and splits, and the calendars. Needs Java, like convert.py.
"""

import json
import sys


def main() -> int:
    import jpype
    import mpxj  # noqa: F401

    jpype.startJVM()
    from org.mpxj.reader import UniversalProjectReader

    project = UniversalProjectReader().read(sys.argv[1])
    tasks = []
    for task in project.getTasks():
        if task.getID() is None or int(task.getID()) == 0:
            continue
        splits = task.getWorkSplits() or []
        tasks.append({
            "uid": int(task.getUniqueID()),
            "name": str(task.getName() or ""),
            "start": str(task.getStart()),
            "finish": str(task.getFinish()),
            "duration": str(task.getDuration()),
            "manual": bool(task.getTaskMode() is not None and str(task.getTaskMode()) == "MANUALLY_SCHEDULED"),
            "splits": [[str(s.getStart()), str(s.getEnd())] for s in splits],
            "predecessors": [int(r.getPredecessorTask().getUniqueID()) for r in task.getPredecessors()],
            "calendar": str(task.getCalendar().getName()) if task.getCalendar() is not None else "",
            "deadline": str(task.getDeadline()) if task.getDeadline() is not None else "",
        })
    calendars = [str(c.getName()) for c in project.getCalendars()]
    print(json.dumps({"tasks": tasks, "calendars": calendars}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
