import React, { useEffect, useState } from 'react';
import axios from 'axios';

const API_URL = 'http://localhost:3001/api/items';

function ItemList() {
    const [items, setItems] = useState([]);
    const [newItem, setNewItem] = useState({ name: '', description: '' });

    // Fetch all items
    useEffect(() => {
        axios.get(API_URL)
            .then(res => setItems(res.data))
            .catch(err => console.error(err));
    }, []);

    // Create new item
    const handleCreate = () => {
        axios.post(API_URL, newItem)
            .then(res => {
                setItems([...items, res.data]);
                setNewItem({ name: '', description: '' });
            })
            .catch(err => console.error(err));
    };

    // Delete item
    const handleDelete = (id) => {
        axios.delete(`${API_URL}/${id}`)
            .then(() => setItems(items.filter(item => item.id !== id)))
            .catch(err => console.error(err));
    };

    return (
        <div>
            <h2>Items</h2>
            <ul>
                {items.map(item => (
                    <li key={item.id}>
                        <strong>{item.name}</strong>: {item.description}
                        <button onClick={() => handleDelete(item.id)}>Delete</button>
                    </li>
                ))}
            </ul>

            <h3>Create New Item</h3>
            <input
                placeholder="Name"
                value={newItem.name}
                onChange={e => setNewItem({ ...newItem, name: e.target.value })}
            />
            <input
                placeholder="Description"
                value={newItem.description}
                onChange={e => setNewItem({ ...newItem, description: e.target.value })}
            />
            <button onClick={handleCreate}>Add</button>
        </div>
    );
}

export default ItemList;


