"""Git exports GIT_DIR and its kin to the commands it runs (hooks in a linked worktree, `git bisect run`).
A test that inherits them runs its throwaway repos' `git init`, `commit` and `config` against the outer
repository: it committed onto the branch being pushed and set `core.bare` there. Dropped before any test runs."""
import os

for _name in ('GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY',
              'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX'):
    os.environ.pop(_name, None)
