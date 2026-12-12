"""Exercise the native module gate in the standalone browser worker."""

from contextvars import ContextVar
from threading import get_ident

import torch
from _wasm_torch_runtime import install_module_handoff, module_handoff_stats

caller = get_ident()
context = ContextVar("module_handoff_test", default=None)
context.set("caller context")


class Child(torch.nn.Module):
    def forward(self, value, *, increment):
        if increment < 0:
            raise ValueError("negative increment")
        return value + increment, get_ident(), context.get(), torch.is_inference_mode_enabled()


class Parent(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.child = Child()

    def forward(self, value, *, increment):
        return self.child(value, increment=increment)


model = Parent()
hook_threads = []
model.child.register_forward_hook(lambda *_: hook_threads.append(get_ident()))
start_depth, stack_free, start_calls = module_handoff_stats()
assert start_depth > 0 and stack_free > 0

install_module_handoff(1000)
with torch.inference_mode():
    assert model(2, increment=4) == (6, caller, "caller context", True)
assert hook_threads == [caller]
assert module_handoff_stats()[2] == start_calls

install_module_handoff(1)
assert model(2, increment=4) == (6, caller, "caller context", False)
assert module_handoff_stats()[2] == start_calls

with torch.inference_mode():
    value, worker, worker_context, inference = model(2, increment=4)
    assert value == 6 and worker != caller
    assert worker_context == "caller context" and inference
    assert hook_threads[-1] == worker
    assert module_handoff_stats()[2] == start_calls + 1
    try:
        model(2, increment=-1)
    except ValueError as error:
        assert str(error) == "negative increment"
    else:
        raise AssertionError("The worker exception did not reach the caller")
    assert model(2, increment=5) == (7, worker, "caller context", True)
assert get_ident() == caller
print("Native module handoff passed", flush=True)
